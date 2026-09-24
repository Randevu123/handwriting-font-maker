// 4단계 확인: 양식을 넣고, 문장 미리보기와 글꼴 파일(.ttf)을 확인한다.
// 실행: node tests/make_photos.mjs && node tests/run_font.mjs  (글꼴 검사는 tests/check_font.py)
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const out = process.env.OUT || fs.mkdtempSync(path.join(os.tmpdir(), "hfm-font-"));
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 820, height: 1200 } });
const page = await ctx.newPage();
const external = [];
page.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");

// 양식 한 장 넣기
await page.click("#tab-add");
await page.evaluate(() => { document.body.dataset.done = ""; });
await page.setInputFiles("#file", ["p1-straight", "p2-tilted", "p3-tilted"].map((n) => path.join(root, "tests", "photos", n + ".jpg")));
await page.waitForFunction(() => document.body.dataset.done !== "", null, { timeout: 60000 });
await page.click("#save-cuts");
await page.waitForFunction(() => /넣었습니다/.test(document.getElementById("save-note").textContent));

// 미리보기
const t0 = Date.now();
await page.click("#tab-preview");
await page.waitForFunction(() => document.body.dataset.pvReady, null, { timeout: 60000 });
const buildMs = Date.now() - t0;
const status = await page.$eval("#pv-status", (e) => e.textContent);
const LAYOUT = JSON.parse(fs.readFileSync(path.join(root, "form", "layout.json"), "utf-8"));
// 꼭 써야 할 글자 수 (영문은 선택이라 4장은 이 테스트에서 넣지 않는다)
const N = [...LAYOUT.chars].filter((c) => !(LAYOUT.optional || "").includes(c)).length;
// 사진에서 일부러 비운 필수 칸 6개 (tests/make_photos.mjs BLANK 중 영문 2칸을 뺀 것)
check(new RegExp(`직접 쓴 글자 ${N - 6}자`).test(status), `글꼴 만들기: ${status} (${buildMs}ms)`);
// 기본 문장은 자취의 문장
check(/^그저 평범한 내 필적, 세상 깊은 곳 영원한 디지털 흔적으로 자취를 남겨 펼쳐줘요\.$/.test(await page.inputValue("#pv-text")), "미리보기 기본 문장은 자취의 문장");
// 시험 사진에서 '2' 칸은 일부러 비워 두었으므로 '2'만 빠져 있어야 한다
await page.fill("#pv-text", "오늘 날씨가 참 좋다 2026");
await page.dispatchEvent("#pv-text", "input");
await page.waitForFunction(() => document.body.dataset.pvReady && document.body.dataset.pvMissing === "2", null, { timeout: 60000 }).catch(() => {});
check(await page.evaluate(() => document.body.dataset.pvMissing) === "2", "'오늘 날씨가 참 좋다 2026': 일부러 비운 '2'만 기본 글꼴, 나머지는 손글씨");
const usesFont = await page.evaluate(() => { const f = getComputedStyle(document.getElementById("pv-out")).fontFamily; return /HandPreview/.test(f) && [...document.fonts].some((x) => /HandPreview/.test(x.family) && x.status === "loaded"); });
check(usesFont, "미리보기가 만든 글꼴을 쓰고, 브라우저가 글꼴을 문제없이 읽음");
if (process.env.SHOTS) await page.locator("#pv-out").screenshot({ path: path.join(process.env.SHOTS, "pv-sentence.png") });

// 없는 글자 표시: 빈칸으로 남긴 '감', 양식에 없는 '뷁'
await page.fill("#pv-text", "감사합니다 뷁!");
await page.waitForFunction(() => document.body.dataset.pvMissing === "감뷁");
const miss = await page.$$eval("#pv-out .missing", (els) => els.map((e) => e.textContent).join(""));
check(miss === "감뷁", `없는 글자는 따로 표시됨: [${miss}] / ${await page.$eval("#pv-missing", (e) => e.textContent)}`);
if (process.env.SHOTS) await page.locator("#pv-out").screenshot({ path: path.join(process.env.SHOTS, "pv-missing.png") });

// 영문(4장은 넣지 않음)은 나눔손글씨 붓으로, 기호는 손글씨로 채워져 빠진 글자가 없다
// (사진에서 일부러 비운 # “ 는 넣지 않는다)
await page.fill("#pv-text", "Hello World (2026)! &1 ‘글씨’ [손] 50% @home");
await page.dispatchEvent("#pv-text", "input");
await page.waitForFunction(() => document.body.dataset.pvReady && document.body.dataset.pvMissing === "2", null, { timeout: 60000 });
check(/나눔손글씨 붓 영문 52자/.test(await page.$eval("#pv-status", (e) => e.textContent)), "영문을 안 쓰면 나눔손글씨 붓 영문 52자로 채움, 기호는 모두 손글씨 (비운 '2'만 빠짐)");
if (process.env.SHOTS) await page.locator("#pv-out").screenshot({ path: path.join(process.env.SHOTS, "pv-latin.png") });

// 여러 줄 긴 문장 (가지런한지 눈으로 보기용)
await page.fill("#pv-text", "죽는 날까지 하늘을 우러러\n한 점 부끄럼이 없기를,\n잎새에 이는 바람에도\n나는 괴로워했다.");
await page.dispatchEvent("#pv-text", "input");
if (process.env.SHOTS) await page.locator("#pv-out").screenshot({ path: path.join(process.env.SHOTS, "pv-poem.png") });

// 글꼴 파일 받기
await page.fill("#pv-name", "우리 손글씨");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#pv-download")]);
const ttf = path.join(out, dl.suggestedFilename());
await dl.saveAs(ttf);
check(/^handwriting-font-\d{4}-\d\d-\d\d\.ttf$/.test(dl.suggestedFilename()), `받은 파일: ${dl.suggestedFilename()} (${Math.round(fs.statSync(ttf).size / 1024)}KB) → ${ttf}`);
check(!external.length, external.length ? `외부 요청: ${external}` : "외부로 나간 요청 없음");
await browser.close();
console.log("TTF=" + ttf);
process.exit(failed ? 1 : 0);
