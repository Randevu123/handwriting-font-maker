// 휴대폰 흉내: 버튼을 손가락으로 눌렀을 때 사진 고르기 창이 열리는지, 여러 장이 처리되는지 본다.
// 실행: node tests/make_photos.mjs && node tests/run_mobile.mjs
import { createRequire } from "module";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium, devices } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
for (const dev of ["iPhone 13", "Pixel 7"]) {
  const ctx = await browser.newContext({ ...devices[dev] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("file://" + path.join(root, "cutter", "index.html"));
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  await page.tap("#tab-add");
  await page.waitForFunction(() => document.body.dataset.done);
  await page.evaluate(() => { document.body.dataset.done = ""; });
  // 버튼 글자 부분을 손가락으로 누른다
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null),
    page.tap("label.file-btn:has(#file)"),
  ]);
  check(!!chooser && chooser.isMultiple(), `${dev}: 버튼을 누르면 사진 고르기 창이 열림 (여러 장 가능: ${chooser && chooser.isMultiple()})`);
  if (chooser) {
    await chooser.setFiles(["p1-straight", "hard-bigphoto", "rw-tilted"].map((n) => path.join(root, "tests", "photos", `${n}.jpg`)));
    const got = await page.waitForFunction(() => document.body.dataset.done !== "" && document.body.dataset.done, null, { timeout: 60000 }).then(() => true).catch(() => false);
    const pages = await page.$$eval("article.photo", (cs) => cs.map((c) => c.dataset.auto));
    check(got && pages.join(",") === "1,1,1", `${dev}: 사진 3장 처리 (큰 사진 포함), 읽은 장 [${pages}]`);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(overflow <= 0, `${dev}: 화면이 옆으로 넘치지 않음 (${overflow}px)`);
  check(!errors.length, errors.length ? `${dev}: 스크립트 오류 ${errors}` : `${dev}: 스크립트 오류 없음`);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `mobile-${dev.replace(/ /g, "")}.png`) });
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
