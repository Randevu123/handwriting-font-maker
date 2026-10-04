#!/usr/bin/env bash
# 모든 화면 테스트를 돌린다. 'FAIL' 줄뿐 아니라 끝난 상태(exit code)도 본다:
# 중간에 멈춘 테스트(시간 초과 등)는 FAIL 줄 없이 끝나므로 exit code로만 알 수 있다.
# 실행: bash tests/run_all.sh   (사진 만들기: node tests/make_photos.mjs 를 먼저)
cd "$(dirname "$0")/.."
export PLAYWRIGHT_PATH="${PLAYWRIGHT_PATH:-$(npm root -g)/playwright}"
bad=0
for t in run_cutter run_collection run_font run_mobile run_center run_home run_review run_editor run_reset run_colab run_ai_refs run_check; do
  log=$(mktemp)
  if timeout 900 node "tests/$t.mjs" > "$log" 2>&1 && ! grep -q '^FAIL' "$log"; then
    echo "통과  $t"
  else
    echo "실패  $t"; grep -E '^FAIL|Error|Timeout' "$log" | head -5; bad=$((bad + 1))
  fi
  rm -f "$log"
done
[ "$bad" -eq 0 ] && echo "모두 통과" || { echo "$bad개 실패"; exit 1; }
