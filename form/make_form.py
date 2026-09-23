"""손글씨 모으기 양식(form.html)과 글자 목록(characters.md)을 만든다.

실행: python3 form/make_form.py
인터넷 연결 없이 이 폴더 안에 form.html, characters.md, layout.json을 새로 쓴다.
"""
import json
from pathlib import Path

HERE = Path(__file__).parent

# ---- 들어갈 글자 ----------------------------------------------------------
# 한글: 일상 문장 30개와 윤동주 「서시」가 모두 써지도록 고른 266자 (가나다 순)
HANGUL = (
    "가각간갈감강같개거걱건걸것게겠겨결경계고공과관괜괴교구국그글금기길"
    "까께꼭꿈꿔끄끝"
    "나난날남났내너네녀녁년노놀눈는늘늦니님"
    "다단달답당대더덕데도돈동되두드든듣들등디"
    "따때또"
    "라락람랑래러럼렇려로루르른를름리릴립"
    "마만많말맙맛머먹며면명몇모몸못무문물뭐미"
    "바반받밤밥방배버번벌별보복본봐부분불비"
    "빠"
    "사살상새생서선성세셨소속손송수스습시식신실심싶"
    "써쓰씀씨"
    "아안않알았앞애야어억엄없었에여연열예오와왔왜요용우운워원웠위으은을음의이인일입있잎"
    "자잘장재저적전점정제조좀좋죄주죽줄중줘지진집"
    "찍"
    "차찮참찾책챙처초추축치친"
    "크큰테팅파피"
    "하학한할함합항해했행형호화회후히힘"
)
CONSONANTS = "ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ"  # ㅋㅋ, ㅎㅎ, ㅇㅇ 같은 표현용
DIGITS = "0123456789"
PUNCT = ".,?!"
CHARS = list(HANGUL + CONSONANTS + DIGITS + PUNCT)

POEM = """죽는 날까지 하늘을 우러러
한 점 부끄럼이 없기를,
잎새에 이는 바람에도
나는 괴로워했다.
별을 노래하는 마음으로
모든 죽어 가는 것을 사랑해야지
그리고 나한테 주어진 길을
걸어가야겠다.

오늘 밤에도 별이 바람에 스치운다."""

# ---- 종이 배치 (단위: mm) ---------------------------------------------------
PAGE_W, PAGE_H = 210, 297
COLS, ROWS = 5, 7
CELL = 32
GRID_X = (PAGE_W - COLS * CELL) / 2  # 25
GRID_Y = 34
MARK = 10       # 모서리 검은 네모 한 변
MARK_GAP = 8    # 종이 끝에서 네모까지 거리
PER_PAGE = COLS * ROWS

FONT = "'Malgun Gothic','맑은 고딕','Apple SD Gothic Neo','Noto Sans KR','Noto Sans CJK KR',sans-serif"


def check():
    assert len(CHARS) == len(set(CHARS)), "겹치는 글자가 있음"
    missing = {c for c in POEM if c.strip() and c not in CHARS}
    assert not missing, f"서시에 필요한 글자가 빠짐: {missing}"


def esc(c):
    return {"&": "&amp;", "<": "&lt;", ">": "&gt;"}.get(c, c)


def page_svg(page_no, total, chars):
    out = [f'<svg class="sheet" viewBox="0 0 {PAGE_W} {PAGE_H}" '
           f'xmlns="http://www.w3.org/2000/svg">',
           f'<rect width="{PAGE_W}" height="{PAGE_H}" fill="#fff"/>']
    # 모서리 표시: 사진에서 종이 위치를 찾는 기준
    far_x, far_y = PAGE_W - MARK_GAP - MARK, PAGE_H - MARK_GAP - MARK
    for x, y in [(MARK_GAP, MARK_GAP), (far_x, MARK_GAP),
                 (MARK_GAP, far_y), (far_x, far_y)]:
        out.append(f'<rect x="{x}" y="{y}" width="{MARK}" height="{MARK}" fill="#000"/>')
    # 머리글
    out.append(f'<text x="{GRID_X}" y="22" font-size="6" font-weight="700" '
               f'fill="#222">손글씨 모으기 양식</text>')
    out.append(f'<text x="{GRID_X}" y="29" font-size="3.6" fill="#555">'
               '칸 가운데 회색 글자 위에 평소 글씨체로 덧써 주세요. '
               '검은 볼펜이나 사인펜이 좋습니다.</text>')
    out.append(f'<text x="{PAGE_W - GRID_X}" y="24" font-size="8" font-weight="700" '
               f'text-anchor="end" fill="#222">{page_no} / {total}</text>')
    # 칸
    for i, ch in enumerate(chars):
        r, c = divmod(i, COLS)
        x, y = GRID_X + c * CELL, GRID_Y + r * CELL
        cx, cy = x + CELL / 2, y + CELL / 2
        out.append(f'<rect x="{x}" y="{y}" width="{CELL}" height="{CELL}" '
                   'fill="none" stroke="#444" stroke-width="0.35"/>')
        # 크기 맞추기용 옅은 점선 십자
        out.append(f'<path d="M{cx} {y + 3}V{y + CELL - 3}M{x + 3} {cy}H{x + CELL - 3}" '
                   'stroke="#e2e2e2" stroke-width="0.25" stroke-dasharray="1 1"/>')
        # 가운데 크게(기본) / 구석에 작게(선택) 두 가지 중 화면 버튼으로 고른다
        out.append(f'<text class="label" x="{x + 1.8}" y="{y + 5.6}" font-size="4.6" '
                   f'fill="#8a8a8a">{esc(ch)}</text>')
        out.append(f'<text class="trace" x="{cx}" y="{cy + 7.5}" font-size="21" '
                   f'text-anchor="middle" fill="#d4d4d4">{esc(ch)}</text>')
    # 바닥글
    first = (page_no - 1) * PER_PAGE + 1
    out.append(f'<text x="{PAGE_W / 2}" y="{GRID_Y + ROWS * CELL + 10}" font-size="3.4" '
               f'text-anchor="middle" fill="#777">{first}번째 ~ {first + len(chars) - 1}번째 글자'
               ' · 칸 밖이나 검은 네모에는 쓰지 마세요</text>')
    out.append('</svg>')
    return "\n".join(out)


def build_html():
    pages = [CHARS[i:i + PER_PAGE] for i in range(0, len(CHARS), PER_PAGE)]
    sheets = "\n".join(
        f'<section class="page">{page_svg(n, len(pages), p)}</section>'
        for n, p in enumerate(pages, 1))
    return f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>손글씨 모으기 양식</title>
<style>
  @page {{ size: A4; margin: 0; }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: #e9e9e6; color: #222; font-family: {FONT}; }}
  svg text {{ font-family: {FONT}; }}
  .guide {{ max-width: 210mm; margin: 24px auto; padding: 20px 24px; background: #fff;
           border-radius: 8px; line-height: 1.6; font-size: 15px; }}
  .guide h1 {{ font-size: 20px; margin: 0 0 8px; }}
  .guide ol {{ margin: 8px 0; padding-left: 22px; }}
  .guide button {{ font: inherit; padding: 8px 14px; margin: 8px 8px 0 0; border: 1px solid #888;
                  border-radius: 6px; background: #f6f6f4; cursor: pointer; }}
  .guide button[aria-pressed="true"] {{ background: #222; color: #fff; border-color: #222; }}
  .page {{ width: 210mm; height: 297mm; margin: 0 auto 24px; background: #fff;
          box-shadow: 0 1px 6px rgba(0,0,0,.2); }}
  .sheet {{ display: block; width: 100%; height: 100%; }}
  body.label-mode .trace {{ display: none; }}
  body:not(.label-mode) .label {{ display: none; }}
  @media screen and (max-width: 820px) {{
    .guide {{ margin: 16px; }}
    .page {{ width: calc(100vw - 32px); height: calc((100vw - 32px) * 297 / 210); }}
  }}
  @media print {{
    body {{ background: #fff; }}
    .guide {{ display: none; }}
    .page {{ margin: 0; box-shadow: none; break-after: page; }}
    .page:last-child {{ break-after: auto; }}
  }}
</style>
</head>
<body>
<div class="guide">
  <h1>손글씨 모으기 양식 ({len(pages)}장, {len(CHARS)}칸)</h1>
  이 안내 상자는 인쇄되지 않습니다.
  <ol>
    <li>키보드에서 <b>Ctrl + P</b>를 누릅니다. 맥에서는 <b>Command + P</b>입니다.</li>
    <li>용지는 <b>A4</b>, 배율은 <b>100%</b> 또는 <b>실제 크기</b>로 둡니다. "페이지에 맞춤"은 끄세요.</li>
    <li>여백은 <b>없음</b>으로 하고, <b>배경 그래픽</b>이 보이면 켜 둡니다.</li>
  </ol>
  칸에 쓸 글자를 어떻게 보여 줄지 고르세요.
  <div>
    <button type="button" id="mode-trace" aria-pressed="true">칸 가운데에 크게 (기본)</button>
    <button type="button" id="mode-label" aria-pressed="false">칸 구석에 작게</button>
  </div>
</div>
{sheets}
<script>
  const a = document.getElementById('mode-label'), b = document.getElementById('mode-trace');
  function set(trace) {{
    document.body.classList.toggle('label-mode', !trace);
    a.setAttribute('aria-pressed', String(!trace));
    b.setAttribute('aria-pressed', String(trace));
  }}
  a.onclick = () => set(false);
  b.onclick = () => set(true);
</script>
</body>
</html>
"""


def build_md():
    pages = [CHARS[i:i + PER_PAGE] for i in range(0, len(CHARS), PER_PAGE)]
    lines = ["# 손글씨 양식에 들어갈 글자 목록", "",
             f"- 모두 {len(CHARS)}칸: 한글 {len(HANGUL)}자, 자음 {len(CONSONANTS)}개, "
             f"숫자 {len(DIGITS)}개, 문장부호 {len(PUNCT)}개",
             f"- 한 장에 가로 {COLS}칸 × 세로 {ROWS}칸, 칸 한 변 {CELL / 10:g}cm, 모두 {len(pages)}장",
             "- 이 파일은 `make_form.py`가 자동으로 만든다. 글자를 바꾸려면 그 파일을 고친다.", "",
             "## 장별 글자 (왼쪽 위부터 오른쪽으로, 한 줄씩 아래로)", ""]
    for n, p in enumerate(pages, 1):
        lines.append(f"### {n}장")
        for r in range(0, len(p), COLS):
            lines.append(f"- {r // COLS + 1}줄: " + " ".join(p[r:r + COLS]))
        lines.append("")
    lines += ["## 완성 확인용 시: 윤동주 「서시」", "",
              "이 목록만으로 아래 시의 모든 글자를 쓸 수 있다.", "", "```", POEM, "```", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    check()
    (HERE / "form.html").write_text(build_html(), encoding="utf-8")
    (HERE / "characters.md").write_text(build_md(), encoding="utf-8")
    # 2단계 글자 자르기 화면이 칸 위치를 알 수 있도록 배치 정보를 남긴다
    layout = {"page_w": PAGE_W, "page_h": PAGE_H, "cols": COLS, "rows": ROWS,
              "cell": CELL, "grid_x": GRID_X, "grid_y": GRID_Y,
              "mark": MARK, "mark_gap": MARK_GAP, "chars": "".join(CHARS)}
    (HERE / "layout.json").write_text(
        json.dumps(layout, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(CHARS)}칸, {-(-len(CHARS) // PER_PAGE)}장 생성")
