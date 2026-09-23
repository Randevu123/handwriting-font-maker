"""글자 모음 화면(index.html)이 컴퓨터 안에서 AI 글자를 만들 때 쓰는 모델 파일을 만든다.

준비 (한 번만):
  pip install torch sconf numpy onnx onnxruntime
  git clone https://github.com/clovaai/dmfont
  curl -LO https://github.com/clovaai/dmfont/releases/download/v1.0.0/korean-handwriting.pth
  npm install onnxruntime-web@1.30.0   (node_modules/onnxruntime-web/dist 를 씀)

실행:
  python3 ai/build_web_model.py --dmfont dmfont --ckpt korean-handwriting.pth \
      --ort node_modules/onnxruntime-web/dist --out handwriting-ai-model.bin

만들어지는 파일 하나에 다음이 모두 들어 있다. 화면은 인터넷에서 아무것도 받지 않는다.
- ONNX Runtime Web(브라우저에서 AI 모델을 돌리는 도구, MIT)의 스크립트와 wasm
- DM-Font(NAVER Clova, MIT) 한글 손글씨 모델을 둘로 나눈 것
  - enc: 글자 그림 → 초성·중성·종성 조각별 특징
  - dec: 조각별 특징 3개 → 글자 그림
- 조각마다 붙는 고정 특징(persistent memory)은 미리 계산해 표로 넣는다
크기를 줄이려고 dec와 표는 8비트(32개씩 묶어 배율), enc는 16비트로 담는다.
(enc는 8비트로 줄이면 획 모양이 눈에 띄게 달라져서 16비트로 둔다)

파일 형식: "HWAIMDL1" + 머리글 길이(4바이트) + 머리글 JSON + 자료
"""
import argparse
import gzip
import re
import json
import struct
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import onnx
import torch
from onnx import numpy_helper

MAGIC = b"HWAIMDL1"
ORT_LICENSE = """MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""
GROUP = 32


def export(dmfont, ckpt, tmp):
    sys.path.insert(0, str(Path(dmfont).resolve()))
    from sconf import Config
    from models import MACore
    from datasets import kor_decompose as kor

    cfg = Config(str(Path(dmfont) / "cfgs" / "kor.yaml"))
    gen = MACore(1, cfg["C"], 1, **cfg.get("g_args", {}), n_comps=kor.N_COMPONENTS, n_comp_types=3, language="kor")
    gen.load_state_dict(torch.load(ckpt, map_location="cpu", weights_only=False)["generator_ema"])
    gen.eval()

    class Enc(torch.nn.Module):
        def __init__(self, e):
            super().__init__()
            self.e = e

        def forward(self, x):
            f = self.e(x)
            return f[-1], self.e.filter_skips(f)[0]

    class Dec(torch.nn.Module):
        def __init__(self, d):
            super().__init__()
            self.d = d

        def forward(self, c, k):
            return self.d(c, [k])

    with torch.no_grad(), warnings.catch_warnings():
        warnings.simplefilter("ignore")
        torch.onnx.export(Enc(gen.component_encoder), (torch.randn(2, 1, 128, 128),), str(tmp / "enc.onnx"),
                          input_names=["img"], output_names=["comp", "skip"],
                          dynamic_axes={"img": {0: "b"}, "comp": {0: "b"}, "skip": {0: "b"}}, opset_version=17, dynamo=False)
        c, k = torch.randn(2, 3, *gen.mem_shape), torch.randn(2, 3, 128, 32, 32)
        torch.onnx.export(Dec(gen.decoder), (c, k), str(tmp / "dec.onnx"), input_names=["comp", "skip"], output_names=["out"],
                          dynamic_axes={"comp": {0: "b"}, "skip": {0: "b"}, "out": {0: "b"}}, opset_version=17, dynamo=False)
        pm = gen.memory.persistent_memory
        persist = pm.hypernet(pm.bias).numpy().astype(np.float32)  # [68, 256, 16, 16]
    return persist, (kor.N_CHO, kor.N_JUNG, kor.N_JONG)


def pack_tensor(a, kind, blobs):
    """a(float32)를 kind 형식으로 담고 자료 위치를 돌려준다"""
    flat = a.reshape(-1).astype(np.float32)
    if kind == "f16":
        data = flat.astype(np.float16).tobytes()
    elif kind == "i8":
        pad = (-flat.size) % GROUP
        g = np.concatenate([flat, np.zeros(pad, np.float32)]).reshape(-1, GROUP)
        scale = np.maximum(np.abs(g).max(1) / 127, 1e-12).astype(np.float32)
        q = np.clip(np.round(g / scale[:, None]), -127, 127).astype(np.int8)
        data = scale.tobytes() + q.reshape(-1)[:flat.size].tobytes()
    else:
        data = flat.tobytes()
    off = sum(len(b) for b in blobs)
    blobs.append(data)
    return {"off": off, "len": len(data), "kind": kind, "n": int(flat.size)}


def split_graph(path, kind, blobs):
    """ONNX 그래프의 큰 가중치를 밖으로 빼서(w.bin 위치 기록) 따로 담는다"""
    m = onnx.load(str(path))
    tensors, pos = [], 0
    for t in m.graph.initializer:
        a = numpy_helper.to_array(t)
        if a.dtype != np.float32 or a.size < 1024:
            continue
        info = pack_tensor(a, kind, blobs)
        info["dst"] = pos
        tensors.append(info)
        t.ClearField("raw_data")
        t.ClearField("float_data")
        t.data_location = onnx.TensorProto.EXTERNAL
        del t.external_data[:]
        for key, val in (("location", "w.bin"), ("offset", str(pos)), ("length", str(a.size * 4))):
            e = t.external_data.add()
            e.key, e.value = key, val
        pos += a.size * 4
    # 그래프 안에 남은 위치 번호 표(정수)는 규칙적이라 gzip으로 크게 줄어든다
    graph = gzip.compress(m.SerializeToString(), 9)
    g = {"off": sum(len(b) for b in blobs), "len": len(graph), "gzip": True}
    blobs.append(graph)
    return {"graph": g, "size": pos, "tensors": tensors}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dmfont", required=True)
    ap.add_argument("--ckpt", required=True)
    ap.add_argument("--ort", required=True, help="onnxruntime-web의 dist 폴더")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    tmp = Path(args.out).parent / "_onnx_tmp"
    tmp.mkdir(exist_ok=True)
    persist, (n_cho, n_jung, n_jong) = export(args.dmfont, args.ckpt, tmp)

    ort = Path(args.ort)
    ort_version = json.loads((ort.parent / "package.json").read_text())["version"]
    blobs = []
    js = classic_script((ort / "ort.wasm.bundle.min.mjs").read_text(encoding="utf-8")).encode()
    wasm = gzip.compress((ort / "ort-wasm-simd-threaded.wasm").read_bytes(), 9)
    header = {
        "format": "handwriting-ai-model", "version": 1, "createdAt": time.strftime("%Y-%m-%d"),
        "notice": "DM-Font (c) 2020-present NAVER Corp., MIT license. ONNX Runtime Web (c) Microsoft Corporation, MIT license.",
        "licenses": {"DM-Font": (Path(args.dmfont) / "LICENSE").read_text(encoding="utf-8"), "ONNX Runtime Web": ORT_LICENSE},
        "ort": {"version": ort_version,
                "js": pack_raw(js, blobs), "wasm": {**pack_raw(wasm, blobs), "gzip": True}},
        "comps": [n_cho, n_jung, n_jong], "size": 128,
        "memShape": list(persist.shape[1:]), "skipShape": [128, 32, 32],
    }
    header["enc"] = split_graph(tmp / "enc.onnx", "f16", blobs)
    header["dec"] = split_graph(tmp / "dec.onnx", "i8", blobs)
    header["persist"] = pack_tensor(persist, "i8", blobs)
    head = json.dumps(header, ensure_ascii=False).encode()
    with open(args.out, "wb") as f:
        f.write(MAGIC + struct.pack("<I", len(head)) + head)
        for b in blobs:
            f.write(b)
    for p in tmp.iterdir():
        p.unlink()
    tmp.rmdir()
    print(f"저장: {args.out} ({Path(args.out).stat().st_size / 1e6:.1f}MB, ONNX Runtime Web {ort_version})")


def classic_script(src):
    """ES 모듈로 된 ONNX Runtime Web을 보통 스크립트로 바꾼다.
    화면을 파일로 열면(file://) 브라우저가 모듈 방식 일꾼을 막기 때문이다.
    - import.meta.url: 파일 위치를 찾는 데만 쓰인다. wasm은 직접 넘기므로 아무 주소나 둔다
    - 끝의 export{a as B,...} → self.ort={B:a,...}"""
    src = src.replace("import.meta.url", '"https://ort.invalid/"')
    m = re.search(r"export\{([^}]*)\};?", src)
    names = ",".join(f"{b.strip()}:{a.strip()}" for a, b in (p.split(" as ") for p in m.group(1).split(",")))
    src = src[:m.start()] + f"self.ort={{{names}}};" + src[m.end():]
    return src.split("//# sourceMappingURL")[0]


def pack_raw(data, blobs):
    off = sum(len(b) for b in blobs)
    blobs.append(data)
    return {"off": off, "len": len(data)}


if __name__ == "__main__":
    main()
