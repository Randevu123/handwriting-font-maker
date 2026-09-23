// AI 글자 확인: 백업 + AI가 만든 글자 파일을 불러와 미리보기와 글꼴에 들어가는지 본다.
// 실행: BACKUP=백업.json AI=ai-glyphs.json OUT=폴더 node tests/run_ai.mjs
//   (AI 파일은 ai/generate.py로 만든다. 글꼴 검사는 python3 tests/check_font.py)
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const ai = JSON.parse(fs.readFileSync(process.env.AI, "utf-8")).glyphs.map((g) => g.char);
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 820, height: 1200 } });
const page = await ctx.newPage();
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");
for (const f of [process.env.BACKUP, process.env.AI]) {
  const t0 = Date.now();
  await page.click("#tab-backup");
  await page.evaluate(() => { document.getElementById("backup-msg").textContent = ""; });
  await page.setInputFiles("#backup-file", f);
  await page.waitForFunction(() => /불러왔습니다/.test(document.getElementById("backup-msg").textContent), null, { timeout: 300000 });
  console.log(`     ${path.basename(f)}: ${await page.$eval("#backup-msg", (e) => e.textContent)} (${Date.now() - t0}ms)`);
}
await page.click("#tab-status");
check(await page.$eval("#ai-count", (e) => e.textContent.replace(/,/g, "")) === String(ai.length), `모인 글자 화면에 AI 글자 ${ai.length}자 표시`);

// AI 글자가 들어간 문장
const aiInText = ai.slice(0, 3);
const text = "오늘 " + aiInText.join("") + " 좋다";
await page.click("#tab-preview");
await page.fill("#pv-text", text);
await page.waitForFunction((want) => document.body.dataset.pvAi === want, aiInText.join(""), { timeout: 60000 });
check(true, `미리보기: AI 글자 [${aiInText.join("")}]는 파란 밑줄로 보임`);
await page.waitForFunction(() => document.body.dataset.pvMissing === "", null, { timeout: 60000 }).catch(() => {});
check(await page.evaluate(() => document.body.dataset.pvMissing) === "", "미리보기: 없는 글자 없음");
if (process.env.OUT) await page.locator("#pv-out").screenshot({ path: path.join(process.env.OUT, "pv-ai.png") });

// AI 글자를 끄면 기본 글꼴(주황)로 돌아간다
await page.uncheck("#pv-use-ai");
await page.waitForFunction((want) => document.body.dataset.pvMissing === want, aiInText.join(""), { timeout: 60000 });
check(true, "AI 글자를 끄면 그 글자는 '아직 없는 글자'로 돌아감");
await page.check("#pv-use-ai");

// 글꼴 파일
const t0 = Date.now();
const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 900000 }), page.click("#pv-download")]);
const ttf = path.join(process.env.OUT || ".", "ai-" + dl.suggestedFilename());
await dl.saveAs(ttf);
console.log(`     ${await page.$eval("#pv-dl-msg", (e) => e.textContent)} (${Math.round((Date.now() - t0) / 1000)}초)`);
check(fs.statSync(ttf).size > 0, `글꼴 파일 저장: ${ttf}`);
await browser.close();
console.log("TTF=" + ttf);
process.exit(failed ? 1 : 0);
