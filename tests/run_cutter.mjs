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
await page.waitForFunction(() => document.body.dataset.ready === "1");
await page.click("#tab-add");
await page.waitForFunction(() => document.body.dataset.done && document.body.dataset.done !== "");

let failed = 0;
const cards = () => page.$$eval("article.photo", (cs) => cs.map((c) => ({ state: c.dataset.state, page: +c.dataset.page || null, auto: +c.dataset.auto || null, empty: c.dataset.empty })));
async function upload(files) {
  await page.evaluate(() => { document.body.dataset.done = ""; });
  const t0 = Date.now();
  await page.setInputFiles("#file", files.map((n) => path.join(root, "tests", "photos", n + ".jpg")));
  await page.waitForFunction(() => document.body.dataset.done !== "", null, { timeout: 60000 });
  return Date.now() - t0;
}
for (const [name, pageNo, expect] of CASES) {
  const ms = await upload([name]);
  const [c] = await cards();
  let ok, got;
  if (expect === "error") { ok = c.state === "error"; got = c.state; }
  else { ok = c.state === "ok" && c.auto === pageNo && c.empty === BLANK[pageNo].join(","); got = `장 ${c.auto}, 빈칸 [${c.empty}]`; }
  if (!ok) failed++;
  console.log(`${ok ? "OK  " : "FAIL"} ${name}: ${got} (기대 ${expect === "error" ? "모서리 못 찾음" : `장 ${pageNo}, 빈칸 [${BLANK[pageNo]}]`}) ${ms}ms`);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + ".png"), fullPage: true });
}

// 1~9장을 한 번에 (순서를 섞어서)
const order = [5, 2, 9, 1, 7, 3, 8, 4, 6];
const ms = await upload(order.map((n) => `all-p${n}`));
const got = (await cards()).map((c) => c.auto);
const ok = got.join(",") === order.join(",");
if (!ok) failed++;
console.log(`${ok ? "OK  " : "FAIL"} 9장 한꺼번에 (글꼴·기울기 제각각, 5장은 거꾸로): 읽은 장 [${got}] (기대 [${order}]) ${ms}ms`);
const btn = await page.$eval("#save-cuts", (b) => b.textContent);
console.log(`     저장 버튼: ${btn}`);
if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "batch.png"), fullPage: true });
console.log(requests.length ? `FAIL 외부 요청 발생: ${requests}` : "OK   외부로 나간 요청 없음");
await browser.close();
process.exit(failed || requests.length ? 1 : 0);
