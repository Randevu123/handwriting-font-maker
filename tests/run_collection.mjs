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
const LAYOUT = JSON.parse(fs.readFileSync(path.join(root, "form", "layout.json"), "utf-8"));
// 꼭 써야 할 글자 수 (영문은 선택이라 4장은 이 테스트에서 넣지 않는다)
const N = [...LAYOUT.chars].filter((c) => !(LAYOUT.optional || "").includes(c)).length;
const GOT = N - 6 - 2; // 일부러 비운 6칸(특수문자 “ # 포함), 눌러서 뺀 2자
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
// 사진을 넣고, exclude에 적은 글자는 눌러서 뺀 뒤 모음에 넣는다
async function addPhoto(page, names, exclude = []) {
  await page.click("#tab-add");
  await page.evaluate(() => { document.body.dataset.done = ""; });
  await page.setInputFiles("#file", [].concat(names).map(photo));
  await page.waitForFunction(() => document.body.dataset.done && document.body.dataset.done !== "");
  for (const ch of exclude) {
    await page.locator("article.photo details").first().evaluate((d) => { d.open = true; });
    await page.locator(`.glyph button.tile[aria-label^="${ch}:"]`).click();
  }
  await page.click("#save-cuts");
  await page.waitForFunction(() => /넣었습니다/.test(document.getElementById("save-note").textContent));
  await page.click("#tab-status");
}
const rewrite = (page) => page.evaluate(() => document.body.dataset.rewrite);

// 1) 양식 3장을 한꺼번에: '가', '각'은 마음에 안 들어서 빼고 넣는다 (4칸은 일부러 빈칸)
let { ctx, page } = await open("first");
check(await num(page, "n-got") === 0, "처음에는 모인 글자 0");
await addPhoto(page, ["p1-tilted", "p2-tilted", "p3-tilted"], ["가", "각"]);
check(await num(page, "n-got") === GOT, `양식을 넣고 두 자를 빼면 모인 글자 ${GOT} (실제 ${await num(page, "n-got")})`);
check(await rewrite(page) === "가각", `뺀 글자는 '다시 쓸 글자'에 담김: [${await rewrite(page)}]`);

// 2) 다시 쓸 종이 받기
await page.click("#tab-form");
const [dlRw] = await Promise.all([page.waitForEvent("download"), page.click("#rw-download")]);
await page.click("#tab-status");
const rwPath = path.join(tmp, dlRw.suggestedFilename());
await dlRw.saveAs(rwPath);
const rwHtml = fs.readFileSync(rwPath, "utf-8");
check(/^rewrite-sheet-\d{4}-\d\d-\d\d\.html$/.test(dlRw.suggestedFilename()) && rwHtml.includes("다시 쓰기 종이 (2자)") && (rwHtml.match(/data-on="1"/g) || []).length === 2,
  `다시 쓸 종이: ${dlRw.suggestedFilename()}, 쓸 칸 ${(rwHtml.match(/data-on="1"/g) || []).length}개`);

// 3) 다시 쓰기 종이 사진(가 날 씨 좋 0 ?)을 넣는다: '가'는 새로 모이고, 나머지는 후보가 된다
await addPhoto(page, fs.readdirSync(path.join(root, "tests", "photos")).filter((f) => /^rw-p\d\.jpg$/.test(f)).map((f) => f.replace(".jpg", "")));
check(await num(page, "n-got") === GOT + 1, `다시 쓰기 종이를 넣은 뒤 모인 글자 ${GOT + 1} (실제 ${await num(page, "n-got")})`);
check(await num(page, "n-choice") === 5, `고를 글자 5 (실제 ${await num(page, "n-choice")})`);
check(await rewrite(page) === "각", `새로 모인 '가'는 다시 쓸 목록에서 빠짐: [${await rewrite(page)}]`);

// 4) '날'의 두 번째 후보를 쓰기로 고른다
await page.click('.cell[aria-label^="날,"]');
await page.locator("#detail-list .cand").nth(1).getByRole("button", { name: "이걸로 쓰기" }).click();
await page.waitForFunction(() => document.getElementById("n-choice").textContent === "4");
check(true, "'날' 후보를 고르자 고를 글자 4");
const pickedNal = await page.$eval('.cell[aria-label^="날,"] img', (i) => i.src);

// 5) '가'를 고친다: 펜으로 선을 하나 긋고 저장
await page.click('.cell[aria-label^="가,"]');
await page.locator("#detail-list .cand").first().getByRole("button", { name: "고치기" }).click();
await page.waitForSelector("#editor:not([hidden])");
const before = await page.$eval('.cell[aria-label^="가,"] img', (i) => i.src);
await page.waitForTimeout(800); // 편집 창으로 부드럽게 스크롤되는 동안 기다린다
const box = await page.locator("#ed-canvas").boundingBox();
await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.9);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.9, { steps: 8 });
await page.mouse.up();
await page.click("#ed-save");
await page.waitForSelector("#editor[hidden]", { state: "attached" });
const after = await page.$eval('.cell[aria-label^="가,"] img', (i) => i.src);
check(after !== before, "고치기: 펜으로 그은 선이 저장되어 글자 그림이 바뀜");

// 6) 브라우저를 껐다 켠다
await ctx.close();
({ ctx, page } = await open("first"));
check(await num(page, "n-got") === GOT + 1 && await num(page, "n-choice") === 4, `브라우저를 다시 켜도 ${GOT + 1}자, 고를 글자 4 그대로`);
check(await page.$eval('.cell[aria-label^="날,"] img', (i) => i.src) === pickedNal, "다시 켜도 '날'은 고른 후보 그대로");
check(await page.$eval('.cell[aria-label^="가,"] img', (i) => i.src) === after, "다시 켜도 고친 '가' 그대로");
check(await rewrite(page) === "각", "다시 켜도 다시 쓸 글자 목록 그대로");

// 7) 백업 파일 저장
await page.click("#tab-backup");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#backup-save")]);
const backupPath = path.join(tmp, dl.suggestedFilename());
await dl.saveAs(backupPath);
const backup = JSON.parse(fs.readFileSync(backupPath, "utf-8"));
check(backup.glyphs.length === GOT + 6 && /^handwriting-backup-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), `백업 파일에 후보 ${backup.glyphs.length}개 (기대 ${GOT + 6}), 이름 ${dl.suggestedFilename()}, ${Math.round(fs.statSync(backupPath).size / 1024)}KB`);
await ctx.close();

// 8) 다른 브라우저(새 프로필)에서 불러오기, 두 번 불러와도 겹치지 않기
({ ctx, page } = await open("second"));
check(await num(page, "n-got") === 0, "새 브라우저는 비어 있음");
for (const round of [1, 2]) {
  await page.click("#tab-backup");
  await page.setInputFiles("#backup-file", backupPath);
  await page.waitForFunction((r) => (r === 1 ? /불러왔습니다/ : /0개를 불러왔습니다/).test(document.getElementById("backup-msg").textContent), round);
  await page.click("#tab-status");
  check(await num(page, "n-got") === GOT + 1 && await num(page, "n-choice") === 4, `${round}번째 불러오기 뒤 ${GOT + 1}자, 고를 글자 4 (실제 ${await num(page, "n-got")}, ${await num(page, "n-choice")})`);
}
check(await page.$eval('.cell[aria-label^="날,"] img', (i) => i.src) === pickedNal && await page.$eval('.cell[aria-label^="가,"] img', (i) => i.src) === after, "불러온 브라우저에서도 고른 후보와 고친 글자 그대로");

// 9) 예시 사진은 모음에 넣을 수 없다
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
