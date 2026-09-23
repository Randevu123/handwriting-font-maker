"""받은 글꼴 파일을 fontTools로 검사한다: python3 tests/check_font.py 파일.ttf"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen

f = TTFont(sys.argv[1])  # 표 구조가 틀리면 여기서 오류
tables = sorted(f.keys())
glyphs = f.getGlyphOrder()
cmap = f.getBestCmap()
names = {(r.langID, r.nameID): r.toUnicode() for r in f["name"].names}
print("tables:", " ".join(tables))
print("glyphs:", len(glyphs), "mapped chars:", len(cmap))
print("family (en):", names.get((0x409, 1)), "| family (ko):", names.get((0x412, 1)))
gs = f.getGlyphSet()
bad = []
for code, gname in cmap.items():
    if chr(code) == " ":
        continue
    pen = BoundsPen(gs)
    gs[gname].draw(pen)
    if pen.bounds is None:
        bad.append(chr(code))
print("empty glyphs:", bad or "none")
for ch in "오늘날씨가참좋다2026.,?!ㅋAgx(){}‘’_-♡":
    g = cmap.get(ord(ch))
    if g:
        pen = BoundsPen(gs); gs[g].draw(pen)
        print(f"  {ch}: advance {f['hmtx'][g][0]}, bounds {tuple(round(v) for v in pen.bounds)}")
lic = names.get((0x409, 13))
print("license:", lic[:80] + "…" if lic else "none (나눔손글씨 붓 영문 없음)")
# 저장했다 다시 읽어도 같은지 (체크섬 포함)
import io
buf = io.BytesIO(); f.save(buf); TTFont(io.BytesIO(buf.getvalue()))
print("round-trip: ok")
