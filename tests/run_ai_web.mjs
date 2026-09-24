// 화면 안에서 AI 글자 만들기 확인 (모델 파일 필요, ai/build_web_model.py로 만든다).
// 실행: BACKUP=백업.json MODEL=handwriting-ai-model.bin node tests/run_ai_web.mjs
//   ONLY: 만들 글자(기본 "닭뷁쀍햏"), FULL=1: 모든 글자를 만들어 걸린 시간을 잰다
import { createRequire } from "module";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1100, height: 1200 } });
const external = [], errors = [];
page.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");
await page.click("#tab-backup");
await page.setInputFiles("#backup-file", process.env.BACKUP);
await page.waitForFunction(() => /불러왔습니다/.test(document.getElementById("backup-msg").textContent), null, { timeout: 120000 });
await page.click("#tab-ai");

check(await page.$eval("#ai-run", (e) => e.disabled) && /아직 없습니다/.test(await page.textContent("#ai-model-state")), "모델 파일이 없으면 시작 단추가 막혀 있음");
await page.setInputFiles("#ai-model-file", process.env.MODEL);
await page.waitForFunction(() => /모델 파일을 넣었습니다/.test(document.getElementById("ai-msg").textContent));
check(/AI 모델 준비됨/.test(await page.textContent("#ai-model-state")) && !(await page.$eval("#ai-run", (e) => e.disabled)), "모델 파일을 고르면 준비됨, 시작 단추가 열림");
const plan = await page.textContent("#ai-plan");
check(/자를 만들 수 있습니다/.test(plan), `만들 수 있는 글자 안내: ${plan.slice(0, 60)}…`);

// 새로 고쳐도 모델 파일은 남아 있다
await page.reload();
await page.waitForFunction(() => document.body.dataset.ready === "1");
await page.click("#tab-ai");
await page.waitForFunction(() => /AI 모델 준비됨/.test(document.getElementById("ai-model-state").textContent));
check(true, "새로 고쳐도 모델 파일이 남아 있음 (다시 고르지 않아도 됨)");

// 멈추기
await page.evaluate(() => { window.AI_WORKERS = 2; window.AI_ONLY = null; });
await page.click("#ai-run");
await page.waitForFunction(() => /조각 모양을 익히는 중/.test(document.getElementById("ai-msg").textContent), null, { timeout: 120000 });
check(await page.isVisible("#ai-studio") && await page.evaluate(() => document.body.dataset.aiStep) === "learn", "AI 작업실이 열리고 1단계 '내 글씨 읽기'가 켜짐");
await page.waitForFunction(() => document.querySelectorAll('.ai-part[data-on="1"]').length > 0 && document.querySelector("#ai-formula .ai-result"), null, { timeout: 60000 });
check(true, "읽는 본보기 글자와 익힌 조각이 보임");
await page.click("#ai-stop");
await page.waitForFunction(() => document.body.dataset.aiState === "stopped", null, { timeout: 60000 });
check(await page.$eval("#ai-stop", (e) => e.hidden) && !(await page.$eval("#ai-run", (e) => e.disabled)), "멈추기: 멈추고 다시 시작할 수 있음");

// 일부 글자만 만들기
const only = process.env.FULL ? null : process.env.ONLY || "닭뷁쀍햏";
await page.evaluate((only) => { window.AI_ONLY = only; delete window.AI_WORKERS; }, only);
const t0 = Date.now();
await page.click("#ai-run");
await page.waitForFunction(() => /done|error/.test(document.body.dataset.aiState || ""), null, { timeout: 3 * 3600 * 1000, polling: 2000 });
const sec = Math.round((Date.now() - t0) / 1000);
const msg = await page.textContent("#ai-msg");
const [got, want] = await page.evaluate((only) => only ? [[...only].filter((c) => col.ai.has(c)).length, [...only].filter((c) => !col.byChar.has(c)).length] : [col.ai.size, 0], only);
check(await page.evaluate(() => document.body.dataset.aiState) === "done", `끝남: ${msg} (${sec}초)`);
check(only ? got === want : got > 10000, `AI 글자 ${got}자가 모음에 들어감`);
check(!(await page.$eval("#ai-line", (e) => e.hidden)), "모인 글자 화면에 AI 글자 줄이 보임");
const studio = await page.evaluate(() => ({ steps: [...document.querySelectorAll("#ai-steps li")].map((l) => l.dataset.state).join(","), wall: document.querySelectorAll("#ai-wall > *").length,
  formula: !!document.querySelector("#ai-formula .ai-result"), now: document.body.dataset.aiNow || "" }));
check(studio.steps === "done,done,done" && studio.wall === Math.min(got, 60) && studio.formula && (!only || only.includes(studio.now)),
  `AI 작업실: 세 단계 모두 끝, 방금 만든 글자 ${studio.wall}개, 마지막 식 '${studio.now}'`);

// 미리보기에 파란 밑줄로 쓰인다
await page.click("#tab-preview");
const sample = only ? only.slice(0, 2) : "뷁쀍";
await page.fill("#pv-text", "오늘 " + sample);
await page.dispatchEvent("#pv-text", "input");
await page.waitForFunction((w) => document.body.dataset.pvAi === w, sample, { timeout: 120000 });
check(true, `미리보기에서 AI 글자 [${sample}]가 쓰임`);
if (process.env.OUT) await page.locator("#pv-out").screenshot({ path: path.join(process.env.OUT, "ai-web-preview.png") });

check(!external.length, `외부로 나간 요청 없음${external.length ? ": " + external.join(", ") : ""}`);
check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
