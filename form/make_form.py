"""손글씨 양식의 글자 목록과 칸 배치를 정한다.

실행: python3 form/make_form.py  → layout.json, characters.md
그다음 node form/build_form.mjs  → form.html, form.pdf (그림은 sheet.js가 그린다)
"""
import json
from pathlib import Path

HERE = Path(__file__).parent

# ---- 들어갈 글자 ----------------------------------------------------------
# 한글: 일상 문장 30개와 윤동주 「서시」가 모두 써지도록 고른 266자 + AI용 14자 (가나다 순)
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
# AI로 나머지 글자를 만들 때 필요한 글자 조각(ㅒ ㅞ ㅠ와 겹받침 등)을 채우는 14자
HANGUL_AI = "얘웬유밖몫앉읽삶넓곬핥읊싫엌"
HANGUL = "".join(sorted(set(HANGUL + HANGUL_AI)))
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
# 칸 한 변 18mm: 한 장에 가로 10칸 × 세로 13칸(130자), 294자는 3장
PAGE_W, PAGE_H = 210, 297
COLS, ROWS = 10, 13
CELL = 18
GRID_X = (PAGE_W - COLS * CELL) / 2  # 15
GRID_Y = 34
MARK = 10       # 모서리 검은 네모 한 변
MARK_GAP = 8    # 종이 끝에서 네모까지 거리
PER_PAGE = COLS * ROWS


def check():
    assert len(CHARS) == len(set(CHARS)), "겹치는 글자가 있음"
    # 초성 19 · 중성 21 · 종성 27(받침 없음 제외)이 한 번 이상 나와야 AI가 모든 한글을 만들 수 있다
    codes = [ord(c) - 0xAC00 for c in HANGUL]
    assert len({c // 588 for c in codes}) == 19 and len({c // 28 % 21 for c in codes}) == 21 \
        and len({c % 28 for c in codes}) == 28, "빠진 한글 조각이 있음"
    missing = {c for c in POEM if c.strip() and c not in CHARS}
    assert not missing, f"서시에 필요한 글자가 빠짐: {missing}"


def build_md():
    pages = [CHARS[i:i + PER_PAGE] for i in range(0, len(CHARS), PER_PAGE)]
    lines = ["# 손글씨 양식에 들어갈 글자 목록", "",
             f"- 모두 {len(CHARS)}칸: 한글 {len(HANGUL)}자, 자음 {len(CONSONANTS)}개, "
             f"숫자 {len(DIGITS)}개, 문장부호 {len(PUNCT)}개",
             f"- 한 장에 가로 {COLS}칸 × 세로 {ROWS}칸, 칸 한 변 {CELL}mm, 모두 {len(pages)}장",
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
    (HERE / "characters.md").write_text(build_md(), encoding="utf-8")
    # 2단계 글자 자르기 화면이 칸 위치를 알 수 있도록 배치 정보를 남긴다
    layout = {"page_w": PAGE_W, "page_h": PAGE_H, "cols": COLS, "rows": ROWS,
              "cell": CELL, "grid_x": GRID_X, "grid_y": GRID_Y,
              "mark": MARK, "mark_gap": MARK_GAP, "chars": "".join(CHARS)}
    (HERE / "layout.json").write_text(
        json.dumps(layout, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(CHARS)}칸, {-(-len(CHARS) // PER_PAGE)}장: layout.json, characters.md 생성")
    print("인쇄용 양식은 node form/build_form.mjs 로 만든다 (form.html, form.pdf)")
