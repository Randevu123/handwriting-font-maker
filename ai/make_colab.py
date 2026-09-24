"""구글 코랩(무료 GPU)에서 돌리는 노트북을 만든다: python3 ai/make_colab.py → ai/finetune_colab.ipynb

generate.py와 finetune.py를 노트북 안에 그대로 넣는다 (저장소가 비공개여도 노트북 파일 하나로 돌아간다).
앱의 'AI로 채우기' 화면에서도 이 노트북 파일을 받을 수 있다 (cutter/build.py가 넣는다).
"""
import json
from pathlib import Path

HERE = Path(__file__).parent


def md(text):
    return {"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}


def code(text):
    return {"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [],
            "source": text.strip("\n").splitlines(keepends=True)}


def build():
    gen = (HERE / "generate.py").read_text(encoding="utf-8")
    fin = (HERE / "finetune.py").read_text(encoding="utf-8")
    cells = [
        md("""
# 자취: 내 손글씨로 AI 더 학습시키기 (무료 GPU)

© 2026 자취 · Made by. 문혁재

자취 앱의 AI 글자가 아쉬울 때, 구글의 무료 GPU로 AI를 **내 글씨로 더 학습시킨 뒤** 나머지 한글을 다시 만듭니다.

**하는 방법** (위에서부터 차례로 ▶ 단추를 누르면 됩니다. 모두 30분~1시간쯤)
1. 위 메뉴 **런타임 → 런타임 유형 변경 → T4 GPU** 를 고르고 저장합니다 (처음 한 번)
2. 아래 칸을 하나씩 실행합니다 (또는 **런타임 → 모두 실행**)
3. 2번 칸에서 앱에서 저장한 **백업 파일**(handwriting-backup-날짜.json)을 고릅니다
4. 끝나면 `ai-glyphs-finetuned.json` 이 내려받아집니다. 앱의 **백업과 복원 → 백업 파일 고르기**로 넣으면 AI 글자가 바뀝니다 (손으로 고친 AI 글자는 그대로)

**알아 둘 것**
- 백업 파일(잘라 낸 글자 그림)이 구글 코랩 서버로 올라갑니다. 사진은 올라가지 않습니다
- 코랩 창을 닫거나 **런타임 → 런타임 연결 해제 및 삭제**를 누르면 올린 파일과 결과가 서버에서 지워집니다
- 무료 GPU는 늘 주어지는 것이 아니라서, 가끔 "GPU를 쓸 수 없다"고 나오면 몇 시간 뒤에 다시 해 보세요
- 쓰는 AI: DM-Font (NAVER Clova, MIT 라이선스) https://github.com/clovaai/dmfont
"""),
        md("## 1. 준비 (AI 코드와 학습된 모델 받기, 2~3분)"),
        code("""
import subprocess, torch
print("GPU:", torch.cuda.get_device_name(0) if torch.cuda.is_available() else "없음 — 런타임 → 런타임 유형 변경 → T4 GPU 를 골라 주세요 (없어도 되지만 아주 느립니다)")
!pip -q install sconf
![ -d dmfont ] || git clone -q https://github.com/clovaai/dmfont
![ -f korean-handwriting.pth ] || curl -sSLO https://github.com/clovaai/dmfont/releases/download/v1.0.0/korean-handwriting.pth
print("준비 끝")
"""),
        code("%%writefile generate.py\n" + gen),
        code("%%writefile finetune.py\n" + fin),
        md("## 2. 백업 파일 올리기\n아래 칸을 실행하면 **파일 선택** 단추가 나옵니다. 앱에서 저장한 백업 파일을 고르세요."),
        code("""
from google.colab import files
up = files.upload()
BACKUP = next(iter(up))
print("올린 파일:", BACKUP)
"""),
        md("## 3. 학습하고 글자 만들기 (30분~1시간)\n`확인용 글자와의 모양 차이`가 줄어들수록 내 글씨에 가까워진 것입니다. 끝나면 비교 그림이 나옵니다. **아랫줄(학습 뒤)이 가운데 줄(학습 전)보다 윗줄(내 글씨)에 더 가까워 보일 때만** 4번에서 받아 넣으세요. 글씨에 따라 크게 나아지지 않을 수도 있습니다."),
        code("""
!python finetune.py "$BACKUP" --dmfont dmfont --ckpt korean-handwriting.pth --out ai-glyphs-finetuned.json --preview compare.png
from IPython.display import Image, display
display(Image("compare.png"))
print("윗줄: 내 글씨 · 가운데: 학습 전 AI · 아랫줄: 학습 뒤 AI (AI가 처음 보는 글자로 비교)")
"""),
        md("## 4. 결과 받기\n내려받은 파일을 앱의 **백업과 복원 → 백업 파일 고르기**로 넣으세요."),
        code("""
files.download("ai-glyphs-finetuned.json")
"""),
    ]
    nb = {"cells": cells, "metadata": {"accelerator": "GPU", "colab": {"provenance": [], "gpuType": "T4"},
                                       "kernelspec": {"name": "python3", "display_name": "Python 3"},
                                       "language_info": {"name": "python"}},
          "nbformat": 4, "nbformat_minor": 0}
    out = HERE / "finetune_colab.ipynb"
    out.write_text(json.dumps(nb, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{out} ({out.stat().st_size // 1024}KB)")


if __name__ == "__main__":
    build()
