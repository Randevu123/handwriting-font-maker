"""손글씨 글자 모음 화면(index.html)을 만든다.

실행: python3 cutter/build.py
app.html(화면 틀)에 cut.js(자르기 계산), font.js(글꼴 만들기), ai.js(AI 글자 만들기), frequent.js(자주 쓰는 글자 순위), app.js(저장과 화면),
양식 배치 정보(form/layout.json), 예시 사진(sample.jpg)을 넣어
인터넷 없이 혼자 열리는 파일 하나로 만든다.
"""
import base64
import json
from pathlib import Path

HERE = Path(__file__).parent
out = (HERE / "app.html").read_text(encoding="utf-8")
out = out.replace("/*CUT_JS*/", (HERE / "cut.js").read_text(encoding="utf-8"))
out = out.replace("/*SHEET_JS*/", (HERE.parent / "form" / "logo" / "logo.js").read_text(encoding="utf-8") + "\n"
                  + (HERE.parent / "form" / "sheet.js").read_text(encoding="utf-8"))
out = out.replace("/*FONT_JS*/", (HERE / "font.js").read_text(encoding="utf-8").replace(
    "/*FALLBACK*/null", (HERE / "fallback" / "latin.json").read_text(encoding="utf-8")))
out = out.replace("/*REVIEW_JS*/", (HERE / "review.js").read_text(encoding="utf-8"))
out = out.replace("/*AI_JS*/", (HERE / "ai.js").read_text(encoding="utf-8"))
out = out.replace("/*FREQ_JS*/", (HERE / "frequent.js").read_text(encoding="utf-8"))
out = out.replace("/*APP_JS*/", (HERE / "app.js").read_text(encoding="utf-8"))
layout = (HERE.parent / "form" / "layout.json").read_text(encoding="utf-8")
sample = HERE / "sample.jpg"
data = ("data:image/jpeg;base64," + base64.b64encode(sample.read_bytes()).decode()) if sample.exists() else ""
# 코랩 노트북(글자 그대로의 JSON 문자열). 스크립트 안이라 "</"는 "<\/"로 바꾼다
nb = HERE.parent / "ai" / "finetune_colab.ipynb"
out = out.replace("/*COLAB*/null", json.dumps(nb.read_text(encoding="utf-8"), ensure_ascii=False).replace("</", "<\\/") if nb.exists() else "null")
out = out.replace("/*LAYOUT*/null", layout).replace('"/*SAMPLE*/"', f'"{data}"')
assert "/*" + "CUT_JS" not in out and "/*" + "LAYOUT" not in out
(HERE / "index.html").write_text(out, encoding="utf-8")
print(f"index.html 생성 ({len(out) // 1024}KB, 예시 사진 {'있음' if data else '없음'})")
