"""모은 손글씨로 나머지 한글을 AI로 만든다 (DM-Font, NAVER Clova, MIT 라이선스).

준비 (한 번만):
  pip install torch torchvision pillow numpy sconf
  git clone https://github.com/clovaai/dmfont
  curl -LO https://github.com/clovaai/dmfont/releases/download/v1.0.0/korean-handwriting.pth

실행:
  python3 ai/generate.py 백업파일.json --dmfont dmfont --ckpt korean-handwriting.pth \
      --out ai-glyphs.json --preview preview.png

- 입력: 글자 모음 화면의 '백업 파일'(handwriting-backup-날짜.json)
- 출력: 같은 백업 형식의 파일. 새로 만든 글자에는 "ai": true 가 붙는다.
  글자 모음 화면의 '백업 → 백업 파일 고르기'로 불러오면 미리보기와 글꼴에 들어간다.
- 직접 쓴 글자는 그대로 두고, 없는 글자만 만든다.
"""
import argparse
import base64
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image

SIZE = 128                      # DM-Font가 다루는 글자 그림 크기
FIRST, LAST = 0xAC00, 0xD7A3    # 한글 완성형 11,172자


def png_to_ink(data_url):
    """앱의 글자 그림(투명 바탕 PNG) → 잉크 세기 배열(0~1)"""
    raw = base64.b64decode(data_url.split(",", 1)[1])
    img = Image.open(io.BytesIO(raw)).convert("RGBA")
    return np.asarray(img)[:, :, 3].astype(np.float32) / 255


def crop(ink):
    ys, xs = np.nonzero(ink > 0.1)
    if not len(xs):
        return None
    return ink[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def to_model_image(ink, canvas):
    """학습 데이터와 같게: 잉크 상자를 정사각형 가운데에 두고 128로 줄인 흰 바탕 검은 글씨"""
    h, w = ink.shape
    side = max(canvas, h, w)
    pad = np.zeros((side, side), np.float32)
    y0, x0 = (side - h) // 2, (side - w) // 2
    pad[y0:y0 + h, x0:x0 + w] = ink
    gray = Image.fromarray(((1 - pad) * 255).astype(np.uint8)).resize((SIZE, SIZE), Image.BILINEAR)
    return (np.asarray(gray, np.float32) / 255 - 0.5) / 0.5  # 학습 때처럼 -1~1


def pick_threshold(refs_model, outs):
    """AI 글자의 획 굵기를 직접 쓴 글자와 맞춘다.
    직접 쓴 글자의 평균 잉크 면적과 같아지는 밝기 기준을 고른다 (모델은 두꺼운 펜 글씨로 배웠다)"""
    def fill(dark):
        # 글자 자신의 테두리 상자 안에서 잉크가 차지하는 비율 (글자 크기와 상관없는 획 굵기 척도)
        ys, xs = np.nonzero(dark)
        return dark[ys.min():ys.max() + 1, xs.min():xs.max() + 1].mean() if len(xs) else 0
    want = float(np.median([fill(m < 0) for m in refs_model]))
    grays = [np.clip((o + 1) / 2, 0, 1) for o in list(outs.values())[:600]]
    best, gap = 0.5, 1e9
    for t in np.linspace(0.1, 0.9, 81):
        cov = float(np.median([fill(g < t) for g in grays]))
        if abs(cov - want) < gap:
            best, gap = float(t), abs(cov - want)
    return best, want


def model_image_to_png(arr, t=0.5):
    """모델 출력(-1~1, 흰 바탕 검은 글씨) → 앱 형식의 투명 바탕 PNG 데이터 URL
    t: 이 밝기보다 어두우면 획으로 본다 (pick_threshold가 고른 값)"""
    gray = np.clip((arr + 1) / 2, 0, 1)
    ink = np.clip((t + 0.1 - gray) / 0.2, 0, 1)
    rgba = np.zeros((SIZE, SIZE, 4), np.uint8)
    rgba[:, :, :3] = (22, 24, 26)
    rgba[:, :, 3] = (ink * 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("backup")
    ap.add_argument("--dmfont", required=True, help="clovaai/dmfont 소스 폴더")
    ap.add_argument("--ckpt", required=True, help="korean-handwriting.pth")
    ap.add_argument("--out", required=True)
    ap.add_argument("--preview", help="만든 글자 일부를 모아 보여 줄 PNG")
    ap.add_argument("--only", help="이 글자들만 만든다 (시험용)")
    ap.add_argument("--batch", type=int, default=64)
    args = ap.parse_args()

    sys.path.insert(0, str(Path(args.dmfont).resolve()))
    from sconf import Config
    from models import MACore
    from datasets import kor_decompose as kor

    backup = json.loads(Path(args.backup).read_text(encoding="utf-8"))
    # 글자마다 고른 후보(없으면 첫 후보)
    picked = {}
    for g in backup["glyphs"]:
        if g.get("ai"):
            continue
        if g["char"] not in picked or g.get("picked"):
            picked[g["char"]] = g
    refs = {c: crop(png_to_ink(g["png"])) for c, g in picked.items() if FIRST <= ord(c) <= LAST}
    refs = {c: v for c, v in refs.items() if v is not None}
    # 조각 기억에는 같은 글자를 여러 번 쓴 후보도 모두 넣는다 (양식을 2부 쓰면 표본이 2배)
    cands = [(c, v) for c, v in ((g["char"], crop(png_to_ink(g["png"]))) for g in backup["glyphs"]
                                 if not g.get("ai") and FIRST <= ord(g["char"]) <= LAST) if v is not None]
    if not refs:
        sys.exit("백업 파일에 한글 글자가 없습니다.")

    # 모든 초성·중성·종성이 한 번 이상 있어야 그 조각이 들어간 글자를 만들 수 있다
    have = [set(), set(), set()]
    for c in refs:
        for k, v in enumerate(kor.decompose(c)):
            have[k].add(v)
    targets = [chr(x) for x in range(FIRST, LAST + 1)] if not args.only else list(args.only)
    targets = [c for c in targets if c not in picked and all(v in have[k] for k, v in enumerate(kor.decompose(c)))]
    lacking = [(kor.CHO_LIST, 0), (kor.JUNG_LIST, 1), (kor.JONG_LIST, 2)]
    missing = [lst[i] for lst, k in lacking for i in range(len(lst)) if i not in have[k]]
    print(f"직접 쓴 한글 {len(refs)}자, 만들 글자 {len(targets)}자" + (f", 없는 조각 {missing}" if missing else ""))

    # 글자 크기 기준: 가장 큰 글자들 쪽(90% 지점)에 맞춘다 (학습 때 글꼴의 가장 큰 글자에 맞춘 것과 비슷하게)
    sides = sorted(max(v.shape) for _, v in cands)
    canvas = sides[int(len(sides) * 0.9)]

    cfg = Config(str(Path(args.dmfont) / "cfgs" / "kor.yaml"))
    gen = MACore(1, cfg["C"], 1, **cfg.get("g_args", {}), n_comps=kor.N_COMPONENTS, n_comp_types=3, language="kor")
    ckpt = torch.load(args.ckpt, map_location="cpu", weights_only=False)
    gen.load_state_dict(ckpt["generator_ema"])
    gen.eval()

    t0 = time.time()
    chars = list(refs)
    print(f"조각 기억에 쓰는 글씨: {len(cands)}개 (글자 {len(chars)}자, 여러 번 쓴 후보 포함)")
    with torch.no_grad():
        gen.reset_dynamic_memory()
        for i in range(0, len(cands), args.batch):
            part = cands[i:i + args.batch]
            imgs = torch.tensor(np.stack([to_model_image(v, canvas) for _, v in part]))[:, None]
            comps = torch.tensor([kor.decompose(c) for c, _ in part])
            gen.encode_write(torch.zeros(len(part), dtype=torch.long), comps, imgs, reset_dynamic_memory=False)
        outs = {}
        for i in range(0, len(targets), args.batch):
            part = targets[i:i + args.batch]
            comps = torch.tensor([kor.decompose(c) for c in part])
            out = gen.read_decode(torch.zeros(len(part), dtype=torch.long), comps)
            for c, o in zip(part, out[:, 0].numpy()):
                outs[c] = o
            done = min(i + args.batch, len(targets))
            if done % 1024 < args.batch or done == len(targets):
                print(f"  {done}/{len(targets)} ({time.time() - t0:.0f}초)")

    t, want = pick_threshold([to_model_image(v, canvas) for _, v in cands], outs)
    print(f"획 굵기 맞춤: 밝기 기준 {t:.2f} (직접 쓴 글자는 글자 상자의 {want:.1%}가 잉크)")
    now = int(time.time() * 1000)
    glyphs = [{"char": c, "png": model_image_to_png(o, t), "page": 0, "addedAt": now, "picked": True, "ai": True} for c, o in outs.items()]
    Path(args.out).write_text(json.dumps({"format": "handwriting-font-maker-backup", "version": 1,
                                          "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "ai": "dmfont",
                                          "glyphs": glyphs}, ensure_ascii=False), encoding="utf-8")
    print(f"저장: {args.out} ({len(glyphs)}자, {Path(args.out).stat().st_size // 1024}KB, {time.time() - t0:.0f}초)")

    if args.preview:
        # 윗줄: 직접 쓴 글자(모델에 넣은 모양), 아랫줄: 새로 만든 글자
        show_ref = chars[:24]
        show_gen = [c for c in "안녕하세요반갑습니다오늘도좋은하루되세요사랑해요감사합니다" if c in outs][:24] or list(outs)[:24]
        cell = SIZE
        sheet = Image.new("L", (cell * 12, cell * 4), 255)
        for k, c in enumerate(show_ref):
            a = Image.fromarray(((to_model_image(refs[c], canvas) + 1) / 2 * 255).astype(np.uint8))
            sheet.paste(a, ((k % 12) * cell, (k // 12) * cell))
        for k, c in enumerate(show_gen):
            ink = np.clip((t + 0.1 - np.clip((outs[c] + 1) / 2, 0, 1)) / 0.2, 0, 1)
            a = Image.fromarray(((1 - ink) * 255).astype(np.uint8))
            sheet.paste(a, ((k % 12) * cell, (2 + k // 12) * cell))
        sheet.save(args.preview)
        print(f"미리보기: {args.preview} (위 2줄 직접 쓴 글자, 아래 2줄 AI가 만든 글자: {''.join(show_gen)})")


if __name__ == "__main__":
    main()
