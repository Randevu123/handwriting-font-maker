"""내 손글씨로 AI를 더 학습시킨 뒤 나머지 한글을 만든다 (DM-Font 추가 학습).

generate.py는 미리 학습된 AI가 내 글씨를 "보고 흉내" 내기만 한다.
이 파일은 그 전에 AI의 그리는 부분(decoder)과 고정 조각 기억을 내 글씨로 더 학습시킨다.
  - 학습 문제: 본보기 한 글자를 빼고, 나머지 본보기로 만든 조각 기억만으로 그 글자를 그려 보게 한다
    (그 글자를 모르는 상태에서 내 글씨처럼 그리는 법을 익힌다)
  - 본보기의 10%는 학습에 쓰지 않고 남겨 두어, 학습 전후로 얼마나 가까워졌는지 재고 가장 좋았던 때를 쓴다
  - 조각 모양을 읽는 부분(encoder)은 그대로 둔다

GPU가 있으면 수십 분, CPU만 있으면 여러 시간 걸린다. 무료 GPU: ai/finetune_colab.ipynb (구글 코랩)

준비 (한 번만):
  pip install torch pillow numpy sconf
  git clone https://github.com/clovaai/dmfont
  curl -LO https://github.com/clovaai/dmfont/releases/download/v1.0.0/korean-handwriting.pth

실행:
  python3 ai/finetune.py 백업파일.json --dmfont dmfont --ckpt korean-handwriting.pth --out ai-glyphs.json

- 출력은 generate.py와 같은 형식이다. 앱의 '백업 → 백업 파일 고르기'로 불러오면 AI 글자가 바뀐다
  (손으로 고친 AI 글자는 그대로 둔다)
"""
import argparse
import json
import random
import sys
import time
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).parent))
from generate import FIRST, LAST, crop, model_image_to_png, pick_threshold, png_to_ink, to_model_image  # noqa: E402


def ink_of(arr, t):
    """모델 출력(-1~1)을 앱과 같은 방법으로 잉크 세기(0~1)로 바꾼다 (generate.model_image_to_png와 같은 식)"""
    return np.clip((t + 0.1 - np.clip((arr + 1) / 2, 0, 1)) / 0.2, 0, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("backup")
    ap.add_argument("--dmfont", required=True, help="clovaai/dmfont 소스 폴더")
    ap.add_argument("--ckpt", required=True, help="korean-handwriting.pth")
    ap.add_argument("--out", required=True)
    ap.add_argument("--steps", type=int, default=1000, help="학습 횟수. 가장 좋았던 때의 모델을 쓴다")
    ap.add_argument("--check", type=int, default=50, help="이만큼 학습할 때마다 남겨 둔 글자로 잰다")
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--only", help="이 글자들만 만든다 (시험용)")
    ap.add_argument("--preview", help="남겨 둔 글자의 정답·학습 전·학습 뒤를 나란히 그린 PNG")
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    sys.path.insert(0, str(Path(args.dmfont).resolve()))
    from sconf import Config
    from models import MACore
    from datasets import kor_decompose as kor

    dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    random.seed(args.seed)
    torch.manual_seed(args.seed)
    print(f"계산 장치: {'GPU (' + torch.cuda.get_device_name(0) + ')' if dev.type == 'cuda' else 'CPU (느립니다)'}", flush=True)

    backup = json.loads(Path(args.backup).read_text(encoding="utf-8"))
    picked = {}
    for g in backup["glyphs"]:
        if g.get("ai"):
            continue
        if g["char"] not in picked or g.get("picked"):
            picked[g["char"]] = g
    ink = {c: crop(png_to_ink(g["png"])) for c, g in picked.items() if FIRST <= ord(c) <= LAST}
    refs = [c for c, v in ink.items() if v is not None]
    if len(refs) < 50:
        sys.exit("직접 쓴 한글이 너무 적습니다 (50자 이상 필요).")
    # 같은 글자를 여러 번 쓴 후보도 모두 본보기로 쓴다 (글꼴에는 고른 후보, 학습에는 모두). 고른 후보가 맨 앞
    items = []
    for c in refs:
        items.append((c, ink[c]))
        for g in backup["glyphs"]:
            if not g.get("ai") and g["char"] == c and g is not picked[c]:
                v = crop(png_to_ink(g["png"]))
                if v is not None:
                    items.append((c, v))
    sides = sorted(max(v.shape) for _, v in items)
    canvas = sides[int(len(sides) * 0.9)]
    item_img = [torch.tensor(to_model_image(v, canvas))[None] for _, v in items]
    item_char = [c for c, _ in items]
    img = {}
    for c, im in zip(item_char, item_img):
        img.setdefault(c, im)  # 글자마다 고른 후보 (확인용 정답)
    comp = {c: kor.decompose(c) for c in refs}

    def addr(parts):
        return [parts[0], kor.N_CHO + parts[1], kor.N_CHO + kor.N_JUNG + parts[2]]

    cfg = Config(str(Path(args.dmfont) / "cfgs" / "kor.yaml"))
    gen = MACore(1, cfg["C"], 1, **cfg.get("g_args", {}), n_comps=kor.N_COMPONENTS, n_comp_types=3, language="kor")
    gen.load_state_dict(torch.load(args.ckpt, map_location="cpu", weights_only=False)["generator_ema"])
    gen.to(dev).eval()  # BN은 학습 때 통계를 그대로 쓴다 (본보기가 적어서)

    # 본보기(후보 모두)의 조각 특징 (encoder는 고정이라 한 번만 계산)
    feat, skip = [None] * len(items), [None] * len(items)
    with torch.no_grad():
        for i in range(0, len(items), 32):
            fs = gen.component_encoder(torch.stack(item_img[i:i + 32]).to(dev))
            sk = gen.component_encoder.filter_skips(fs)[0]
            for j in range(fs[-1].shape[0]):
                feat[i + j], skip[i + j] = fs[-1][j], sk[j]
    sum_f, sum_k, cnt = {}, {}, {}
    cf, ck, cn = {}, {}, {}  # 글자마다 그 글자 후보들의 합 (한 글자를 통째로 뺄 때 쓴다)
    for i, c in enumerate(item_char):
        cn[c] = cn.get(c, 0) + 1
        for t, a in enumerate(addr(comp[c])):
            sum_f[a] = sum_f.get(a, 0) + feat[i][t]
            sum_k[a] = sum_k.get(a, 0) + skip[i][t]
            cnt[a] = cnt.get(a, 0) + 1
            cf[(c, t)] = cf.get((c, t), 0) + feat[i][t]
            ck[(c, t)] = ck.get((c, t), 0) + skip[i][t]

    def memory(parts, leave_out=None):
        """조각 기억: 그 조각이 들어간 본보기(후보 모두)의 평균. leave_out 글자는 후보까지 통째로 빼고 계산한다
        (그 글자를 전혀 모르는 상태에서 그려 보게 하려고)"""
        fs, ks = [], []
        for t, a in enumerate(addr(parts)):
            n = cnt.get(a, 0) - (cn[leave_out] if leave_out else 0)
            if n <= 0:
                return None
            f, k = sum_f[a], sum_k[a]
            if leave_out:
                f, k = f - cf[(leave_out, t)], k - ck[(leave_out, t)]
            fs.append(f / n)
            ks.append(k / n)
        return torch.stack(fs), torch.stack(ks)

    def decode(parts_list, leave=None):
        ms = [memory(p, l) for p, l in zip(parts_list, leave or [None] * len(parts_list))]
        ok = [i for i, m in enumerate(ms) if m is not None]
        if not ok:
            return ok, None
        f = torch.stack([ms[i][0] for i in ok])
        k = torch.stack([ms[i][1] for i in ok])
        a = torch.tensor([addr(parts_list[i]) for i in ok], device=dev)
        return ok, gen.decoder(gen.memory.persistent_memory(f, a), [k])

    # 학습용과 확인용(10%)으로 나눈다. 빼면 조각이 사라지는 글자는 학습에 못 쓴다
    usable = [c for c in refs if memory(comp[c], c) is not None]
    random.shuffle(usable)
    held = usable[:max(10, len(usable) // 10)]
    train = [c for c in usable if c not in held]
    # 학습 문제: 학습용 글자의 후보 하나하나 (2부를 쓰면 문제가 2배)
    train_items = [i for i, c in enumerate(item_char) if c in set(train)]

    ref_model = [im[0].numpy() for im in item_img]

    def score():
        """확인용 글자와의 모양 차이 (0~1, 작을수록 비슷함).
        앱처럼 획 굵기를 내 글씨에 맞춘 뒤(밝기 기준) 잉크 자리가 겹치지 않는 비율(1 - IoU)을 잰다.
        회색으로 흐릿하게 그려 점수만 좋아지는 것을 막으려고 그냥 밝기 차이(L1)는 쓰지 않는다"""
        with torch.no_grad():
            ok, out = decode([comp[c] for c in held], held)
        outs = {held[i]: out[j, 0].cpu().numpy() for j, i in enumerate(ok)}
        t, _ = pick_threshold(ref_model, outs)
        ious = []
        for c, o in outs.items():
            a, b = ink_of(o, t) > 0.5, img[c][0].numpy() < 0
            ious.append((a & b).sum() / max(1, (a | b).sum()))
        return 1 - float(np.mean(ious)), outs, t

    params = list(gen.decoder.parameters()) + list(gen.memory.persistent_memory.parameters())
    for p in gen.parameters():
        p.requires_grad_(False)
    for p in params:
        p.requires_grad_(True)
    opt = torch.optim.Adam(params, lr=args.lr, betas=(0.5, 0.999))
    first, before, t_before = score()
    best, best_state, best_step = first, {k: v.detach().clone() for k, v in gen.state_dict().items()}, 0
    print(f"본보기 {len(refs)}자, 여러 번 쓴 후보까지 글씨 {len(items)}개 (학습 {len(train)}자·{len(train_items)}개, 확인용 {len(held)}자). 학습 전 모양 차이 {first:.3f}", flush=True)
    t0 = time.time()
    for step in range(1, args.steps + 1):
        batch = random.sample(train_items, min(args.batch, len(train_items)))
        chars = [item_char[i] for i in batch]
        ok, out = decode([comp[c] for c in chars], chars)
        loss = torch.stack([(out[j] - item_img[batch[i]].to(dev)).abs().mean() for j, i in enumerate(ok)]).mean()
        opt.zero_grad()
        loss.backward()
        opt.step()
        if step % args.check == 0 or step == args.steps:
            now, _, _ = score()
            mark = ""
            if now < best:
                best, best_step, mark = now, step, " (가장 좋음)"
                best_state = {k: v.detach().clone() for k, v in gen.state_dict().items()}
            left = (time.time() - t0) / step * (args.steps - step)
            print(f"  {step}/{args.steps}번 학습: 확인용 글자와의 모양 차이 {now:.3f}{mark} · 약 {left / 60:.0f}분 남음", flush=True)
    gen.load_state_dict(best_state)
    _, after, t_after = score()
    print(f"학습 끝: 모양 차이 {first:.3f} → {best:.3f} ({best_step}번째가 가장 좋음, {(1 - best / first) * 100:.0f}% 줄어듦)", flush=True)

    # 나머지 한글 만들기: 모든 본보기로 조각 기억을 만든다
    have = [set(), set(), set()]
    for c in refs:
        for k, v in enumerate(comp[c]):
            have[k].add(v)
    targets = [chr(x) for x in range(FIRST, LAST + 1)] if not args.only else list(args.only)
    targets = [c for c in targets if c not in picked and all(v in have[k] for k, v in enumerate(kor.decompose(c)))]
    print(f"만들 글자 {len(targets)}자", flush=True)
    outs = {}
    with torch.no_grad():
        for i in range(0, len(targets), 64):
            part = targets[i:i + 64]
            ok, out = decode([kor.decompose(c) for c in part])
            for j, k in enumerate(ok):
                outs[part[k]] = out[j, 0].cpu().numpy()
            if (i // 64) % 20 == 0:
                print(f"  {min(i + 64, len(targets))}/{len(targets)}", flush=True)
    t, want = pick_threshold([img[c][0].numpy() for c in refs], outs)
    now_ms = int(time.time() * 1000)
    glyphs = [{"char": c, "png": model_image_to_png(o, t), "page": 0, "addedAt": now_ms, "picked": True, "ai": True} for c, o in outs.items()]
    Path(args.out).write_text(json.dumps({"format": "handwriting-font-maker-backup", "version": 1,
                                          "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "ai": "dmfont-finetuned",
                                          "finetune": {"steps": best_step, "before": round(first, 4), "after": round(best, 4)},
                                          "glyphs": glyphs}, ensure_ascii=False), encoding="utf-8")
    print(f"저장: {args.out} ({len(glyphs)}자, {Path(args.out).stat().st_size // 1024 // 1024}MB, 모두 {(time.time() - t0) / 60:.0f}분)", flush=True)

    if args.preview:
        from PIL import Image
        show = list(after)[:12]
        cell = 128
        sheet = Image.new("L", (cell * len(show), cell * 3), 255)
        for k, c in enumerate(show):
            # 앱에 들어갈 모양 그대로(획 굵기를 맞춘 뒤) 보여 준다
            for row, ink in enumerate((img[c][0].numpy() < 0, ink_of(before[c], t_before), ink_of(after[c], t_after))):
                a = Image.fromarray(((1 - ink.astype(np.float32)) * 255).astype(np.uint8))
                sheet.paste(a, (k * cell, row * cell))
        sheet.save(args.preview)
        print(f"비교 그림: {args.preview} (윗줄 내 글씨, 가운데 학습 전 AI, 아랫줄 학습 뒤 AI: {''.join(show)})")


if __name__ == "__main__":
    main()
