// 프로그램에 넣을 파일을 app/ 폴더에 모은다: 화면(index.html), AI 모델
// 먼저 저장소 위에서 python3 cutter/build.py 로 index.html을 만들어 둔다.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const out = path.join(here, "app");
fs.mkdirSync(out, { recursive: true });
const files = [
  ["cutter/index.html", "index.html"],
  ["ai/web/handwriting-ai-model.bin", "handwriting-ai-model.bin"],
];
for (const [from, to] of files) {
  const src = path.join(root, from);
  if (!fs.existsSync(src)) { console.error(`없음: ${from}`); process.exit(1); }
  fs.copyFileSync(src, path.join(out, to));
  console.log(`${from} → app/${to} (${Math.round(fs.statSync(src).size / 1024)}KB)`);
}
