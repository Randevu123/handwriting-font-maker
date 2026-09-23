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
const BLANK = [4, 17, 33, CHARS.indexOf("2")];
const REWRITE = ["가", "날", "씨", "좋", "0", "?"].map((c) => CHARS.indexOf(c)).sort((x, y) => x - y);
const CASES = ["p1-straight", "p1-tilted", "p1-upside", "p1-lightbg", "hard-blur", "hard-dark", "hard-steep",
  "hard-warm", "hard-sideways", "hard-bigphoto", "hard-lowjpeg"];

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
for (const name of CASES) {
  const ms = await upload([name]);
  const [c] = await cards();
  report(c.state === "ok" && c.empty === BLANK.join(","), `${name}: 빈칸 [${c.empty}] (기대 [${BLANK}]) ${ms}ms`);
  if (process.env.SHOTS && name === "p1-tilted") await page.screenshot({ path: path.join(process.env.SHOTS, "cut-p1.png"), fullPage: true });
}
{
  const ms = await upload(["bad-cropped"]);
  const [c] = await cards();
  report(c.state === "error", `bad-cropped: ${c.state} (기대 모서리 못 찾음) ${ms}ms`);
}
{
  const ms = await upload(["rw-tilted"]);
  const [c] = await cards();
  report(c.state === "ok" && c.cuts === REWRITE.join(","), `다시 쓰기 종이: 잘린 칸 [${c.cuts}] (기대 [${REWRITE}]) ${ms}ms`);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "cut-rw.png"), fullPage: true });
}
{
  const ms = await upload(["p1-straight", "rw-tilted"]);
  const got = (await cards()).map((c) => c.auto).join(",");
  const note = await page.$eval("#save-note", (e) => e.textContent);
  report(got === "1,1" && /1장이 두 번/.test(note), `양식 + 다시 쓰기 종이 한꺼번에: 장 [${got}], 안내 "${note.slice(0, 40)}…" ${ms}ms`);
}
console.log(requests.length ? `FAIL 외부 요청 발생: ${requests}` : "OK   외부로 나간 요청 없음");
await browser.close();
process.exit(failed || requests.length ? 1 : 0);
