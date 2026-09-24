// 'AI로 채우기' 화면에서 코랩 노트북 파일을 받는지, 노트북에 추가 학습 코드가 그대로 들어 있는지 확인한다.
// 실행: python3 ai/make_colab.py && python3 cutter/build.py && node tests/run_colab.mjs
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");
await page.click("#tab-ai");
await page.click("#ai-colab summary");
check(await page.isVisible("#ai-colab-save"), "AI로 채우기 화면에 '코랩 노트북 파일 받기'가 있음");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#ai-colab-save")]);
const file = await dl.path();
const nb = JSON.parse(fs.readFileSync(file, "utf-8"));
const src = nb.cells.map((c) => c.source.join("")).join("\n");
const fin = fs.readFileSync(path.join(root, "ai", "finetune.py"), "utf-8");
check(dl.suggestedFilename() === "jachwi-finetune-colab.ipynb" && nb.nbformat === 4, `노트북 파일: ${dl.suggestedFilename()}`);
check(src.includes(fin.trim()) && src.includes("files.upload") && src.includes("files.download"), "노트북에 지금의 finetune.py와 올리기·받기 칸이 들어 있음");
check(/노트북 업로드로 여세요/.test(await page.textContent("#ai-colab-msg")), "받은 뒤 여는 방법 안내");
await page.click("#ai-colab-backup");
check(await page.isVisible('[data-panel="backup"]'), "'백업 파일 저장하러 가기'는 백업 화면으로");
check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
