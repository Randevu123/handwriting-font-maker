"""양식 머리글에 넣을 로고를 흑백으로 바꾼다.

실행: python3 form/logo/make_logo.py 원본로고.png
  → form/logo/logo-bw.png (흑백, 여백을 잘라 낸 것)과 form/logo/logo.js (sheet.js가 쓰는 데이터 URL)
- 바탕은 흰색, 가장 진한 색(남색 글씨)은 검정, 주황·청록 같은 옅은 색은 회색 단계로 남긴다
"""
import base64
import io
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).parent
im = Image.open(sys.argv[1]).convert("RGB")
a = np.asarray(im).astype(np.float32)
bg = np.median(np.concatenate([a[:8].reshape(-1, 3), a[-8:].reshape(-1, 3)]), axis=0)
lum = a @ np.array([0.299, 0.587, 0.114], np.float32)
bgl = float(bg @ np.array([0.299, 0.587, 0.114]))
# 잉크가 있는 곳만 잘라 낸다 (둘레에 조금 여백)
ink = np.abs(a - bg).sum(2) > 40
ys, xs = np.nonzero(ink)
pad = 6
y0, y1, x0, x1 = max(ys.min() - pad, 0), min(ys.max() + pad + 1, a.shape[0]), max(xs.min() - pad, 0), min(xs.max() + pad + 1, a.shape[1])
lum = lum[y0:y1, x0:x1]
# 가장 진한 색(아래 2%)을 검정, 바탕을 흰색으로 늘린다
dark = float(np.percentile(lum[ink[y0:y1, x0:x1]], 2))
v = np.clip((lum - dark) / (bgl - dark), 0, 1)
out = Image.fromarray((v * 255).round().astype(np.uint8), "L")
out.save(HERE / "logo-bw.png", optimize=True)
buf = io.BytesIO()
out.save(buf, "PNG", optimize=True)
w, h = out.size
(HERE / "logo.js").write_text(
    "// form/logo/make_logo.py가 만든 파일. 양식 머리글 로고(흑백)\n"
    f"const SHEET_LOGO = {{ w: {w}, h: {h}, src: \"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode()}\" }};\n",
    encoding="utf-8")
print(f"logo-bw.png {w}x{h}, {len(buf.getvalue()) // 1024}KB")
