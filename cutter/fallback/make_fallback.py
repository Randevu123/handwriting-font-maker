"""영문을 직접 쓰지 않았을 때 대신 쓸 글자(나눔손글씨 붓, SIL OFL 1.1)의 윤곽선을 뽑는다.

준비: npm pack @fontsource/nanum-brush-script && tar xzf fontsource-nanum-brush-script-*.tgz
실행: python3 cutter/fallback/make_fallback.py package/files/nanum-brush-script-latin-400-normal.woff
  → cutter/fallback/latin.json (A–Z, a–z의 윤곽선 점과 곡선 표시, 폭)
글꼴 파일 자체는 저장소에 넣지 않고, 필요한 52자의 윤곽선만 넣는다. 라이선스 전문은 OFL.txt.
"""
import json
import string
import sys
from pathlib import Path

from fontTools.ttLib import TTFont

HERE = Path(__file__).parent
f = TTFont(sys.argv[1])
cmap, glyf, hmtx = f.getBestCmap(), f["glyf"], f["hmtx"]
out = {}
for ch in string.ascii_letters:
    name = cmap[ord(ch)]
    g = glyf[name]
    coords, ends, flags = g.getCoordinates(glyf)
    contours, start = [], 0
    for e in ends:
        contours.append([[int(round(coords[i][0])), int(round(coords[i][1])), int(flags[i] & 1)] for i in range(start, e + 1)])
        start = e + 1
    out[ch] = {"adv": hmtx[name][0], "contours": contours}
data = {
    "font": "Nanum Brush Script",
    "copyright": f["name"].getDebugName(0),
    "license": "SIL Open Font License 1.1 (https://openfontlicense.org)",
    "upm": f["head"].unitsPerEm,
    "glyphs": out,
}
(HERE / "latin.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"latin.json: {len(out)}자, {(HERE / 'latin.json').stat().st_size // 1024}KB")
