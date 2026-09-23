// 글자 자르기 화면에 테스트 사진을 넣고, 빈칸으로 둔 칸만 정확히 빈칸으로 나오는지 확인한다.
// 실행: node tests/make_photos.mjs && node tests/run_cutter.mjs
import { createRequire } from "module";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const BLANK = { 1: [4, 17, 33], 9: [2] };
const CASES = [
  ["p1-straight", 1], ["p1-tilted", 1], ["p1-upside", 1], ["p1-lightbg", 1], ["p9-tilted", 9],
  ["hard-blur", 1], ["hard-dark", 1], ["hard-steep", 1], ["hard-warm", 1],
  ["hard-sideways", 1], ["hard-bigphoto", 1], ["hard-lowjpeg", 1], ["bad-cropped", 1, "error"],
];

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 820, height: 1200 } });
const requests = [];
page.on("request", (r) => { if (!r.url().startsWith("file:") && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) requests.push(r.url()); });
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.done && document.body.dataset.done !== "");

let failed = 0;
for (const [name, pageNo, expect] of CASES) {
  await page.evaluate(() => { document.body.dataset.done = ""; });
  await page.selectOption("#page", String(pageNo));
  await page.setInputFiles("#file", path.join(root, "tests", "photos", name + ".jpg"));
  const t0 = Date.now();
  await page.waitForFunction(() => document.body.dataset.done !== "", null, { timeout: 30000 });
  const ms = Date.now() - t0;
  const r = await page.evaluate(() => ({
    done: document.body.dataset.done,
    empty: [...document.querySelectorAll(".glyph")].flatMap((g, i) => (g.classList.contains("empty") ? [i] : [])),
    status: document.getElementById("status").textContent,
  }));
  const want = expect === "error" ? "모서리 못 찾음" : BLANK[pageNo].join(",");
  const ok = expect === "error" ? r.done === "error" : r.empty.join(",") === want;
  if (!ok) failed++;
  console.log(`${ok ? "OK  " : "FAIL"} ${name}: 빈칸 [${r.empty}] (기대 [${want}]) 채워진 칸 ${r.done}, ${ms}ms - ${r.status}`);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + ".png"), fullPage: true });
}
console.log(requests.length ? `FAIL 외부 요청 발생: ${requests}` : "OK   외부로 나간 요청 없음");
await browser.close();
process.exit(failed || requests.length ? 1 : 0);
