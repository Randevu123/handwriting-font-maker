# 나머지 한글을 AI로 만들기

직접 쓴 글자(양식 308자 중 한글 280자)를 본보기로, 한글 완성형 11,172자 중 쓰지 않은 글자를 만든다.

- 모델: [DM-Font](https://github.com/clovaai/dmfont) (NAVER Clova, ECCV 2020, MIT 라이선스)의 한글 손글씨 학습 모델
- 원리: 한글을 초성·중성·종성 조각으로 보고, 직접 쓴 글자에서 조각별 모양을 익혀 다른 조합을 그린다
- 그래서 초성 19·중성 21·종성 27가지가 한 번 이상 나오도록 양식에 14자(얘 웬 유 밖 몫 앉 읽 삶 넓 곬 핥 읊 싫 엌)를 더했다
- 직접 쓴 글자가 있는 자리와 손으로 고친 AI 글자는 새로 만들지 않는다

## 방법 1: 글자 모음 화면 안에서 (권장, 컴퓨터 브라우저)
손글씨가 컴퓨터 밖으로 나가지 않는다. 화면은 인터넷에서 아무것도 받지 않는다.
1. `handwriting-ai-model.bin`(약 61MB)을 한 번 준비한다 (아래 '모델 파일 만들기')
2. 글자 모음 화면 → '모인 글자' 탭 → '나머지 한글 AI로 만들기' → 모델 파일 고르기 (처음 한 번만. 브라우저 저장소에 남는다)
3. 'AI 글자 만들기 시작'. 일꾼(Web Worker) 최대 4개가 나눠 만든다
   - 시험 컴퓨터(CPU 4개, 일꾼 3개, 헤드리스 크롬): 10,892자에 약 26분
   - 만든 글자는 300자씩 바로 저장된다. 멈추기를 눌러도 만든 만큼은 남는다
4. 미리보기에서 AI 글자는 파란 밑줄로 보인다

### 모델 파일 만들기
```
pip install torch sconf numpy onnx onnxruntime
git clone https://github.com/clovaai/dmfont
curl -LO https://github.com/clovaai/dmfont/releases/download/v1.0.0/korean-handwriting.pth
npm install onnxruntime-web@1.30.0
python3 ai/build_web_model.py --dmfont dmfont --ckpt korean-handwriting.pth \
    --ort node_modules/onnxruntime-web/dist --out handwriting-ai-model.bin
```
- 파일 하나에 ONNX Runtime Web(브라우저에서 AI 모델을 돌리는 도구, MIT)과 DM-Font 모델이 함께 들어 있다
- 크기를 줄이려고 글자 그리는 부분은 8비트, 조각 특징을 뽑는 부분은 16비트로 담았다
  - 파이썬(32비트)으로 만든 글자와 비교해 획 테두리 픽셀이 1% 정도 다르다 (테스트: 닭 똠 뭘 뷁 쀍 췌 햏 흙)
- 화면을 파일로 열어도(file://) 돌도록 ONNX Runtime Web의 모듈 스크립트를 보통 스크립트로 바꿔 담는다
- 라이선스 전문은 파일 머리글(`licenses`)에 들어 있다
  - DM-Font 저장소는 MIT(NAVER)다. NOTICE에 FUNIT(NVIDIA, CC BY-NC-SA 4.0, 비상업)이 함께 적혀 있는데, 확인해 보니 FUNIT에서 온 코드는 `models/modules/modules.py`의 `weights_init` 함수 하나이고, 처음부터 학습할 때 초깃값을 정하는 데만 쓴다(`train.py`)
  - 이 저장소는 DM-Font 코드를 담지 않는다(스크립트가 실행할 때 받아 쓴다). 모델 파일(ONNX), 화면 안 AI, generate.py, finetune.py 어디에서도 `weights_init`을 쓰지 않는다. 학습된 가중치는 NAVER가 DM-Font 저장소에 공개한 것이다
  - 법률 판단은 아니다. 사업에 쓸 때는 전문가 검토를 받을 것

## 방법 2: 파이썬 스크립트
이 과정은 손글씨를 스크립트를 돌리는 컴퓨터로 옮긴다.
1. 글자 모음 화면 → 백업 → 백업 파일 저장
2. `python3 ai/generate.py 백업.json --dmfont dmfont --ckpt korean-handwriting.pth --out ai-glyphs.json --preview preview.png`
   - 그래픽 카드 없이 CPU 4개로 약 15분 (10,895자)
3. 글자 모음 화면 → 백업 → 백업 파일 고르기 → `ai-glyphs.json`

## 방법 3: 내 글씨로 AI를 더 학습시키기 (무료 구글 코랩 GPU, 품질이 더 좋음)
방법 1·2는 미리 학습된 AI가 내 글씨를 보고 흉내만 낸다. 이 방법은 먼저 AI를 내 글씨로 더 학습시킨다.
이 과정은 백업 파일(잘라 낸 글자 그림)을 구글 코랩 서버로 올린다. 사진은 올리지 않는다.
1. 글자 모음 화면 → 백업 → 백업 파일 저장
2. 'AI로 채우기' 화면 → 'AI 글자가 아쉬우면' → '코랩 노트북 파일 받기' (`ai/finetune_colab.ipynb`와 같은 파일)
3. colab.research.google.com → 파일 → 노트북 업로드 → 런타임 유형 T4 GPU → 모두 실행 → 백업 파일 고르기
4. 받아진 `ai-glyphs-finetuned.json`을 백업 → 백업 파일 고르기로 넣는다 (손으로 고친 AI 글자는 그대로)

- `ai/finetune.py`: 본보기 한 글자를 빼고 나머지 본보기로 만든 조각 기억만으로 그 글자를 그리게 하며, 그리는 부분(decoder)과 고정 조각 기억을 학습한다. 조각 모양을 읽는 부분(encoder)은 그대로 둔다
  - 본보기의 10%는 학습에 쓰지 않고 남겨 두어 학습 전후를 재고, 가장 좋았던 때의 모델로 글자를 만든다
  - 재는 법: 앱처럼 획 굵기를 내 글씨에 맞춘 뒤 잉크 자리가 겹치지 않는 비율(1 - IoU). 밝기 차이(L1)는 흐릿한 회색 그림일수록 좋게 나와서 쓰지 않는다
  - 시험 결과(본보기에 없던 글자 기준): 손글씨풍 글꼴을 가짜 손글씨로 쓴 시험은 600번에 겹침 0.43 → 0.60으로 뚜렷이 좋아졌다.
    실제 손글씨(사진 4장, 329자)는 CPU로 400번에 모양 차이 0.729 → 0.671(8%)로 조금 좋아졌고, 글자에 따라 나빠진 것도 있었다(햏, 흙).
    400번까지 계속 좋아지는 중이었으므로 GPU로 더 오래 학습하면 나아질 여지가 있다. 노트북의 비교 그림을 보고 넣을지 정한다
  - GPU가 없으면 CPU로도 돈다 (아주 느림). 직접 돌릴 때: `python3 ai/finetune.py 백업.json --dmfont dmfont --ckpt korean-handwriting.pth --out ai-glyphs-finetuned.json --preview compare.png`
- `ai/make_colab.py`가 generate.py와 finetune.py를 넣어 노트북을 만들고, `cutter/build.py`가 그 노트북을 화면에 넣는다
- 무료 GPU 조건: 코랩 무료는 GPU·시간을 보장하지 않는다(https://research.google.com/colaboratory/faq.html). 캐글 노트북도 주마다 무료 GPU 시간이 있다(https://www.kaggle.com/docs/efficient-gpu-usage)

## 다른 모델 시험: MX-Font (2026-09)
- [MX-Font](https://github.com/clovaai/mxfont) (NAVER, ICCV 2021, MIT)의 공개 모델(`generator.pth`)은 중국어 글꼴로 학습한 것이다. 한글 학습 모델은 공개되어 있지 않다([fewshot-font-generation](https://github.com/clovaai/fewshot-font-generation)도 같음)
- MX-Font는 만들 글자의 뼈대를 표준 글꼴에서 가져오고, 모양(스타일)만 내 글씨에서 가져온다
- 시험: 손글씨풍 글꼴 2개를 가짜 손글씨로, 본보기 양식 한글 329자, 처음 보는 흔한 받침 글자 150자. 잉크 모양만 잘라 크기를 맞춘 뒤 겹침(IoU)
  | 가짜 손글씨 | DM-Font(지금) | MX-Font(뼈대: WenQuanYi) | MX-Font(뼈대: NAVER 한글 source.ttf) |
  |---|---|---|---|
  | Gamja Flower | 0.456 | 0.284 | 0.340 |
  | Hi Melody | 0.412 | 0.225 | 0.251 |
- 결과: MX-Font 글자는 받침까지 반듯하지만 표준 글꼴에 가깝고 손글씨 느낌(기울기·비율)이 약하다. 공개 모델 그대로는 DM-Font보다 못하다
- 한글로 쓰려면 한글 글꼴 수십~수백 개로 처음부터 학습해야 한다(GPU로 며칠 규모)

## 표본이 늘면 받침이 나아지는가 (2026-09)
- 가짜 손글씨(Gamja Flower), 본보기 = 양식 329자 + 흔한 받침 글자 N자(쌍·겹받침 먼저). 처음 보는 글자로 겹침(IoU)
  | 본보기 | 학습 없이: 흔한 받침 | 학습 없이: 쌍·겹받침 | 추가 학습 300번: 흔한 받침 | 추가 학습 300번: 쌍·겹받침 |
  |---|---|---|---|---|
  | 329자 (+0) | 0.433 | 0.393 | 0.647 | 0.549 |
  | 429자 (+100) | 0.447 | 0.402 | 0.660 | 0.596 |
  | 629자 (+300) | 0.458 | 0.412 | 0.683 | 0.607 |
  | 929자 (+600) | 0.466 | 0.419 | 0.701 | 0.597 |
- 표본을 늘리면 조금씩 좋아지지만, 가장 큰 차이는 추가 학습(약 +0.2)이다. 쌍·겹받침은 추가 학습과 함께 +100자까지 크게 늘고(+0.05) 그 뒤로는 거의 그대로다
- 글꼴 1개, 학습 300번, 한 번씩만 돌린 결과라 ±0.01 정도는 흔들릴 수 있다

## "표준 글꼴 생김새 + 내 글씨 스타일" 시험: MX-Font 추가 학습 (2026-09)
- MX-Font(중국어 공개 모델)를 가짜 손글씨로 300번 추가 학습(뼈대: NAVER 한글 source.ttf)해 DM-Font 추가 학습과 비교. 처음 보는 받침 글자 150자
  | | 학습 전: 제자리 / 모양 | 300번 학습 뒤: 제자리 / 모양 |
  |---|---|---|
  | DM-Font | 0.440 / 0.456 | **0.643 / 0.629** |
  | MX-Font | 0.239 / 0.341 | 0.551 / 0.519 |
- MX-Font도 학습하면 손글씨 느낌이 크게 살아나지만, 중국어로 배운 탓에 ㅇ을 네모(ㅁ)로 그리는 버릇(징→짐, 빵→빰)이 남고 쌍자음·겹받침 모양이 흐트러진다
- 결론: 생각은 맞지만, 한글로 학습한 MX-Font(또는 비슷한 모델)가 있어야 제 몫을 한다. 지금은 DM-Font 추가 학습이 낫다
