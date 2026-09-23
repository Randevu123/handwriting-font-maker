"""양식 머리글에 넣을 로고를 흑백으로 바꾼다.

실행: python3 form/logo/make_logo.py 원본로고.png
  → form/logo/logo-bw.png (흑백, 여백을 잘라 낸 것)과 form/logo/logo.js (sheet.js가 쓰는 데이터 URL)
    logo.js에는 프로그램 화면용 색 로고(BRAND_LOGO)와 로고 무늬만 떼어 낸 것(BRAND_MARK)도 들어 있다
  → desktop/build/icon.png (프로그램 아이콘, 1024×1024)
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
def data_url(img):
    b = io.BytesIO()
    img.save(b, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(b.getvalue()).decode()


# 색 로고: 바탕을 투명하게 (밝을수록 투명)
color = im.crop((x0, y0, x1, y1)).convert("RGBA")
ca = np.asarray(color).astype(np.float32)
alpha = np.clip((bgl - (ca[:, :, :3] @ np.array([0.299, 0.587, 0.114]))) / 40, 0, 1)
alpha = np.maximum(alpha, (np.abs(ca[:, :, :3] - bg).sum(2) > 40).astype(np.float32))
ca[:, :, 3] = alpha * 255
color = Image.fromarray(ca.astype(np.uint8), "RGBA")
cw = 520
color_small = color.resize((cw, round(color.height * cw / color.width)), Image.LANCZOS)
# 로고 무늬(왼쪽 '지취' 그림)만: 왼쪽 글자 묶음과 '자취' 글씨 사이 빈 세로줄에서 자른다
cols = ink[y0:y1, x0:x1].sum(0)
gap = next(x for x in range(int(cols.size * 0.3), cols.size) if cols[x] == 0)
mark = color.crop((0, 0, gap, color.height))
side = max(mark.size)
sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
sq.paste(mark, ((side - mark.width) // 2, (side - mark.height) // 2), mark)
mark_small = sq.resize((256, 256), Image.LANCZOS)
# 프로그램 아이콘: 흰 둥근 네모 위에 로고 무늬
icon = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
from PIL import ImageDraw
ImageDraw.Draw(icon).rounded_rectangle((40, 40, 984, 984), radius=200, fill=(250, 248, 243, 255))
m = sq.resize((760, 760), Image.LANCZOS)
icon.paste(m, (132, 132), m)
icon_dir = HERE.parent.parent / "desktop" / "build"
icon_dir.mkdir(parents=True, exist_ok=True)
icon.save(icon_dir / "icon.png")

(HERE / "logo.js").write_text(
    "// form/logo/make_logo.py가 만든 파일\n"
    "// SHEET_LOGO: 양식 머리글 로고(흑백), BRAND_LOGO: 프로그램 화면용 색 로고, BRAND_MARK: 로고 무늬(정사각형)\n"
    f"const SHEET_LOGO = {{ w: {w}, h: {h}, src: \"{data_url(out)}\" }};\n"
    f"const BRAND_LOGO = {{ w: {color_small.width}, h: {color_small.height}, src: \"{data_url(color_small)}\" }};\n"
    f"const BRAND_MARK = {{ w: 256, h: 256, src: \"{data_url(mark_small)}\" }};\n",
    encoding="utf-8")
print(f"logo-bw.png {w}x{h}, {len(buf.getvalue()) // 1024}KB")
