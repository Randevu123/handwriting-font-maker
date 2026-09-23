// 3단계 확인: 글자를 모으고, 브라우저를 껐다 켜도 남는지, 백업 파일로 다른 브라우저에 옮겨지는지 본다.
// 실행: node tests/make_photos.mjs && node tests/run_collection.mjs
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const url = "file://" + path.join(root, "cutter", "index.html");
const photo = (n) => path.join(root, "tests", "photos", n + ".jpg");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hfm-"));
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };
const external = [];

async function open(profile) {
  const ctx = await chromium.launchPersistentContext(path.join(tmp, profile), {
    executablePath: process.env.CHROME, acceptDownloads: true, viewport: { width: 820, height: 1200 },
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
  await page.goto(url);
  await page.waitForFunction(() => document.body.dataset.ready === "1");
  return { ctx, page };
}
const num = (page, id) => page.$eval("#" + id, (e) => +e.textContent);
async function addPhoto(page, name, pageNo) {
  await page.click("#tab-add");
  await page.evaluate(() => { document.body.dataset.done = ""; });
  await page.setInputFiles("#file", photo(name));
  await page.waitForFunction(() => document.body.dataset.done && document.body.dataset.done !== "");
  const auto = await page.$eval("article.photo", (c) => +c.dataset.auto);
  if (auto !== pageNo) throw new Error(`${name}: 장 번호를 ${auto}로 읽음 (기대 ${pageNo})`);
  await page.click("#save-cuts");
  await page.waitForFunction(() => /넣었습니다/.test(document.getElementById("save-note").textContent));
  await page.click("#tab-status");
}

// 1) 두 장 넣기
let { ctx, page } = await open("first");
check(await num(page, "n-got") === 0, "처음에는 모인 글자 0");
await addPhoto(page, "p1-tilted", 1);
check(await num(page, "n-got") === 32, `1장 넣은 뒤 모인 글자 32 (실제 ${await num(page, "n-got")})`);
await addPhoto(page, "p9-tilted", 9);
check(await num(page, "n-got") === 45, `9장 넣은 뒤 모인 글자 45 (실제 ${await num(page, "n-got")})`);
check(await num(page, "n-left") === 294 - 45, "남은 글자 249");

// 2) 같은 장을 한 번 더 넣으면 후보가 늘고 '고를 글자'가 생긴다
await addPhoto(page, "p1-straight", 1);
check(await num(page, "n-got") === 45, "같은 장을 다시 넣어도 모인 글자 수는 그대로 45");
check(await num(page, "n-choice") === 32, `고를 글자 32 (실제 ${await num(page, "n-choice")})`);

// 3) '가'의 두 번째 후보를 쓰기로 고른다
await page.click('.cell[aria-label^="가,"]');
await page.locator("#detail-list .cand").nth(1).getByRole("button", { name: "이걸로 쓰기" }).click();
await page.waitForFunction(() => document.getElementById("n-choice").textContent === "31");
check(true, "'가' 후보를 고르자 고를 글자 31");
const pickedGa = await page.$eval('.cell[aria-label^="가,"] img', (i) => i.src);

// 4) 브라우저를 껐다 켠다
await ctx.close();
({ ctx, page } = await open("first"));
check(await num(page, "n-got") === 45 && await num(page, "n-choice") === 31, "브라우저를 다시 켜도 45자, 고를 글자 31 그대로");
check(await page.$eval('.cell[aria-label^="가,"] img', (i) => i.src) === pickedGa, "다시 켜도 '가'는 고른 후보 그대로");

// 5) 백업 파일 저장
await page.click("#tab-backup");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#backup-save")]);
const backupPath = path.join(tmp, dl.suggestedFilename());
await dl.saveAs(backupPath);
const backup = JSON.parse(fs.readFileSync(backupPath, "utf-8"));
check(backup.glyphs.length === 45 + 32 && /^handwriting-backup-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), `백업 파일에 후보 ${backup.glyphs.length}개 (기대 77), 이름 ${dl.suggestedFilename()}, ${Math.round(fs.statSync(backupPath).size / 1024)}KB`);
check(/지금까지 모은 글자가 모두/.test(await page.$eval("#backup-state", (e) => e.textContent)), "백업 뒤 '모두 들어 있음' 안내");
await ctx.close();

// 6) 다른 브라우저(새 프로필)에서 불러오기
({ ctx, page } = await open("second"));
check(await num(page, "n-got") === 0, "새 브라우저는 비어 있음");
await page.click("#tab-backup");
await page.setInputFiles("#backup-file", backupPath);
await page.waitForFunction(() => /불러왔습니다/.test(document.getElementById("backup-msg").textContent));
await page.click("#tab-status");
check(await num(page, "n-got") === 45 && await num(page, "n-choice") === 31, `불러온 뒤 45자, 고를 글자 31 (실제 ${await num(page, "n-got")}, ${await num(page, "n-choice")})`);
check(await page.$eval('.cell[aria-label^="가,"] img', (i) => i.src) === pickedGa, "불러온 브라우저에서도 '가'는 고른 후보 그대로");

// 7) 같은 백업을 또 불러와도 겹치지 않는다
await page.click("#tab-backup");
await page.setInputFiles("#backup-file", backupPath);
await page.waitForFunction(() => /0개를 불러왔습니다/.test(document.getElementById("backup-msg").textContent));
await page.click("#tab-status");
check(await num(page, "n-got") === 45 && await num(page, "n-choice") === 31, "같은 백업을 두 번 불러와도 그대로");

// 8) 예시 사진은 모음에 넣을 수 없다
await page.click("#tab-add");
await page.click("#sample");
await page.waitForFunction(() => document.body.dataset.done && document.body.dataset.done !== "");
check(await page.$eval("#save-cuts", (b) => b.disabled), "예시 사진은 '모음에 넣기'가 막혀 있음");
if (process.env.SHOTS) {
  await page.click("#tab-status");
  await page.screenshot({ path: path.join(process.env.SHOTS, "status.png"), fullPage: true });
}
await ctx.close();

check(!external.length, external.length ? `외부 요청 발생: ${external}` : "외부로 나간 요청 없음");
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
