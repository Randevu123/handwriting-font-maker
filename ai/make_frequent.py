"""자주 쓰는 한글 글자 순위를 만든다: python3 ai/make_frequent.py → cutter/frequent.js

5단계 '자주 쓰는 글자 확인'에서 AI 글자 중 꼭 눈으로 볼 글자를 고르는 데 쓴다.
wordfreq(https://github.com/rspeer/wordfreq)의 한국어 단어 빈도에서 단어마다 빈도 × 들어 있는 횟수를 글자별로 더해 순위를 매긴다.
wordfreq의 단어 목록은 위키백과, 영화 자막(OpenSubtitles) 등에서 모은 것이고 CC BY-SA 4.0으로 배포된다.
그래서 여기서 만든 글자 순위(frequent.js)도 CC BY-SA 4.0을 따른다 (출처: wordfreq, Robyn Speer).
pip install wordfreq 가 필요하다 (만들 때만. 앱은 만든 파일만 쓴다).
"""
from collections import Counter
from pathlib import Path

from wordfreq import get_frequency_dict

TOP = 1000


def main():
    count = Counter()
    for word, f in get_frequency_dict("ko", "best").items():
        for ch in word:
            if "가" <= ch <= "힣":
                count[ch] += f
    total = sum(count.values())
    rank = count.most_common(TOP)
    cover = {}
    acc = 0
    for i, (_, f) in enumerate(rank, 1):
        acc += f
        if i % 100 == 0:
            cover[i] = round(acc / total, 4)
    chars = "".join(ch for ch, _ in rank)
    out = Path(__file__).parent.parent / "cutter" / "frequent.js"
    out.write_text(
        "// 자주 쓰는 한글 글자 순위 (많이 쓰는 것부터 %d자). ai/make_frequent.py가 만든다.\n" % TOP
        + "// 출처: wordfreq 한국어 단어 빈도 (Robyn Speer, https://github.com/rspeer/wordfreq), CC BY-SA 4.0\n"
        + "// 이 순위 목록도 CC BY-SA 4.0을 따른다. 앞에서 N자가 일상 글에서 차지하는 비율: "
        + ", ".join(f"{k}자 {v:.1%}" for k, v in cover.items()) + "\n"
        + "\"use strict\";\n"
        + f"const FREQUENT = \"{chars}\";\n",
        encoding="utf-8")
    print(out, len(chars), cover)


if __name__ == "__main__":
    main()
