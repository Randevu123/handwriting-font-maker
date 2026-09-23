// 글자 자르기 화면에 테스트 사진을 넣고, 빈칸으로 둔 칸만 정확히 빈칸으로 나오는지 확인한다.
// 실행: node tests/make_photos.mjs && node tests/run_cutter.mjs
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const L = JSON.parse(fs.readFileSync(path.join(root, "form", "layout.json"), "utf-8"));
const CHARS = [...L.chars];
const PER = L.cols * L.rows;
const BLANK = [4, 17, 33, CHARS.indexOf("2"), CHARS.indexOf("Z"), CHARS.indexOf("q")];
const REWRITE = ["가", "날", "씨", "좋", "0", "?"].map((c) => CHARS.indexOf(c));
const local = (list, pg) => list.filter((i) => Math.floor(i / PER) === pg - 1).map((i) => i % PER).sort((x, y) => x - y).join(",");
const RW_PAGES = [...new Set(REWRITE.map((i) => Math.floor(i / PER) + 1))].sort();
const CASES = [...["p1-straight", "p1-tilted", "p1-upside", "p1-lightbg", "hard-blur", "hard-dark", "hard-steep",
  "hard-warm", "hard-sideways", "hard-bigphoto", "hard-lowjpeg"].map((n) => [n, 1]), ["p2-tilted", 2], ["p3-tilted", 3], ["p4-tilted", 4], ["legacy-p1", 1]];

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 820, height: 1200 } });
const requests = [];
page.on("request", (r) => { if (!r.url().startsWith("file:") && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) requests.push(r.url()); });
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");
await page.click("#tab-add");
await page.waitForFunction(() => document.body.dataset.done && document.body.dataset.done !== "");

let failed = 0;
const cards = () => page.$$eval("article.photo", (cs) => cs.map((c) => ({ state: c.dataset.state, auto: +c.dataset.auto || null, empty: c.dataset.empty, cuts: c.dataset.cuts })));
async function upload(files) {
  await page.evaluate(() => { document.body.dataset.done = ""; });
  const t0 = Date.now();
  await page.setInputFiles("#file", files.map((n) => path.join(root, "tests", "photos", n + ".jpg")));
  await page.waitForFunction(() => document.body.dataset.done !== "", null, { timeout: 90000 });
  return Date.now() - t0;
}
const report = (ok, msg) => { if (!ok) failed++; console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); };
for (const [name, pg] of CASES) {
  const ms = await upload([name]);
  const [c] = await cards();
  const want = local(BLANK, pg);
  report(c.state === "ok" && c.auto === pg && c.empty === want, `${name}: 장 ${c.auto}, 빈칸 [${c.empty}] (기대 장 ${pg}, 빈칸 [${want}]) ${ms}ms`);
}
{
  const ms = await upload(["bad-cropped"]);
  const [c] = await cards();
  report(c.state === "error", `bad-cropped: ${c.state} (기대 모서리 못 찾음) ${ms}ms`);
}
for (const pg of RW_PAGES) {
  const ms = await upload([`rw-p${pg}`]);
  const [c] = await cards();
  const want = local(REWRITE, pg);
  report(c.state === "ok" && c.auto === pg && c.cuts === want, `다시 쓰기 종이 ${pg}장: 잘린 칸 [${c.cuts}] (기대 [${want}]) ${ms}ms`);
}
{
  const files = ["p3-tilted", "p1-straight", ...RW_PAGES.map((p) => `rw-p${p}`), "p2-tilted"];
  const ms = await upload(files);
  const got = (await cards()).map((c) => c.auto).join(",");
  const want = [3, 1, ...RW_PAGES, 2].join(",");
  const note = await page.$eval("#save-note", (e) => e.textContent);
  report(got === want && /두 번 이상/.test(note), `양식 3장 + 다시 쓰기 종이 한꺼번에: 장 [${got}] (기대 [${want}]) ${ms}ms`);
}
console.log(requests.length ? `FAIL 외부 요청 발생: ${requests}` : "OK   외부로 나간 요청 없음");
await browser.close();
process.exit(failed || requests.length ? 1 : 0);
