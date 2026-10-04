// 5단계 확인 화면: ② 자주 쓰는 글자 확인(필수, 끝내야 저장), ④ 모든 글자 한 번에 보기(최종 검수), 조각에서 뺀 기록(aiSkip)의 백업.
// ① 조각 보기는 AI 모델이 있어야 해서 run_pieces.mjs에서 본다.
// 실행: node tests/run_check.mjs
import { createRequire } from "module";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");

// 필수 글자는 모두 직접 쓰고, 자주 쓰는 글자 중 나머지는 AI 글자로
const info = await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(40, 30, 12, 70); x.fillRect(70, 50, 40, 12);
  await addGlyphs(REQUIRED.map((char) => ({ char, png: c.toDataURL(), page: 1 })));
  const aiChars = [...FREQUENT].slice(0, 900).filter((ch) => !col.byChar.has(ch)).concat(["뷁", "햏"]);
  await tx("glyphs", "readwrite", (g) => { for (const char of aiChars) g.add({ char, png: c.toDataURL(), page: 0, addedAt: 1, ai: true }); });
  await loadCollection(); renderAll(); showTab("home");
  return { must: fqInfo().list.length, ai: col.ai.size };
});
check(info.must > 300 && info.must < 800, `자주 쓰는 800자 중 직접 쓰지 않은 AI 글자 ${info.must}자가 확인 대상`);
check(new RegExp(`자주 쓰는 글자 ${info.must}자를 확인`).test(await page.textContent("#next-title")), "처음 화면: 다음 할 일은 자주 쓰는 글자 확인");

// 저장이 막혀 있다
await page.click("#tab-preview");
check(await page.isVisible("#pv-must") && await page.$eval("#pv-download", (b) => b.disabled), "6단계: 확인 전에는 저장 단추가 잠기고 안내가 보임");
await page.uncheck("#pv-use-ai");
check(!(await page.isVisible("#pv-must")) && !(await page.$eval("#pv-download", (b) => b.disabled)), "AI 글자를 쓰지 않으면 저장할 수 있음");
await page.check("#pv-use-ai");
check(await page.$eval("#pv-download", (b) => b.disabled), "AI 글자를 다시 쓰면 다시 잠김");
await page.click("#pv-must-go");
check(await page.isVisible("#fq-panel"), "'확인하러 가기' → 5단계 자주 쓰는 글자 확인");

// 자주 쓰는 글자 확인: 40자씩, 많이 쓰는 것부터
const tiles = await page.$$eval("#fq-grid .fq-tile", (bs) => bs.map((b) => b.dataset.ch));
const order = await page.evaluate(() => fqInfo().list.slice(0, 40));
check(tiles.length === 40 && tiles.join("") === order.join(""), `한 화면에 40자, 많이 쓰는 글자부터 (${tiles.slice(0, 8).join("")}…)`);
// 하나를 눌러 고치기 → 저장하면 확인한 것으로, 목록에서 빠진다
const first = tiles[0];
await page.click(`#fq-grid .fq-tile[data-ch="${first}"]`);
await page.waitForSelector("#editor:not([hidden])");
check(await page.evaluate((c) => ed.g && ed.g.char === c && ed.g.ai, first), `'${first}'를 누르면 고치기 창이 열림`);
await page.click("#ed-pencil");
const [x0, y0] = await page.evaluate(() => { const b = $("ed-canvas").getBoundingClientRect(); return [b.left + 8, b.top + 8]; });
await page.mouse.click(x0, y0);
await page.click("#ed-save");
await page.waitForFunction(() => $("editor").hidden);
await page.waitForFunction((c) => !document.querySelector(`#fq-grid .fq-tile[data-ch="${c}"]`), first);
check(await page.evaluate((c) => { const g = col.ai.get(c); return !!g.orig && isReviewed(g); }, first), "고쳐서 저장한 글자는 확인한 것으로 남고 화면에서 빠짐");
check(await page.$$eval("#fq-grid .fq-tile", (b) => b.length) === 40, "빈 자리는 다음 글자로 채워짐");
// '모두 괜찮아요'를 끝까지
let rounds = 0;
while (await page.evaluate(() => fqInfo().left.length) && rounds < 40) {
  const before = await page.evaluate(() => document.body.dataset.fqLeft);
  await page.click("#fq-ok"); rounds++;
  await page.waitForFunction((b) => document.body.dataset.fqLeft !== b, before);
}
check(await page.evaluate(() => fqInfo().left.length) === 0 && /모두 확인했습니다/.test(await page.textContent("#fq-state")), `'이 40자 모두 괜찮아요'를 ${rounds}번 눌러 모두 확인`);
await page.click("#tab-preview");
check(!(await page.isVisible("#pv-must")) && !(await page.$eval("#pv-download", (b) => b.disabled)), "확인을 마치면 저장할 수 있음");
await page.click("#tab-home");
check(!/자주 쓰는 글자/.test(await page.textContent("#next-title")), `다음 할 일이 넘어감 (${await page.textContent("#next-title")})`);
// AI 글자가 바뀌면(다시 만들면) 다시 확인해야 한다
const again = await page.evaluate(async (c) => { const g = col.ai.get(c), x = document.createElement("canvas"); x.width = x.height = 128; x.getContext("2d").fillRect(50, 50, 20, 20); await putGlyph({ ...g, png: x.toDataURL() }); return fqInfo().left; }, order[5]);
check(again.length === 1 && again[0] === order[5], "그림이 바뀐 AI 글자는 다시 확인 대상");
await page.evaluate((c) => putGlyph({ ...col.ai.get(c), reviewed: hash(col.ai.get(c).png) }), order[5]);

// ④ 모든 글자 한 번에 보기
await page.click("#tab-review");
await page.locator("#av-panel").scrollIntoViewIfNeeded();
const av0 = await page.evaluate(() => ({ list: av.list.length, tiles: document.querySelectorAll("#av-inner .av-tile").length, all: avAll().length }));
check(av0.list === av0.all && av0.all > 11172, `전체: 한글 11,172자 + 영문·숫자·기호 = ${av0.all}자`);
check(av0.tiles > 0 && av0.tiles < 600, `보이는 줄만 그림 (${av0.tiles}칸)`);
check(/0 \/|봤어요/.test(await page.textContent("#av-state")) && await page.$eval("#av-done", (b) => b.disabled), "처음에는 '최종 검수 끝'이 잠김");
await page.fill("#av-find", "뷁");
await page.press("#av-find", "Enter");
check(await page.isVisible('.av-tile[data-ch="뷁"]') && await page.$eval('.av-tile[data-ch="뷁"]', (b) => b.classList.contains("ai")), "찾아가기: '뷁'으로 바로 내려가고, AI 글자 표시");
await page.click('.av-tile[data-ch="뷁"]');
await page.waitForSelector("#editor:not([hidden])");
check(await page.evaluate(() => ed.g.char === "뷁"), "글자를 누르면 고치기 창");
await page.click("#ed-cancel");
await page.click('[data-av="missing"]');
const miss = await page.evaluate(() => av.list.length);
check(miss === await page.evaluate(() => avAll().filter((c) => !col.byChar.has(c) && !col.ai.has(c)).length) && miss > 9000, `빠진 글자만 보기: ${miss}자`);
await page.click('[data-av="fixed"]');
check(await page.evaluate(() => av.list.includes(fqInfo().list[0])), "고친 글자만 보기에 방금 고친 글자가 있음");
await page.click('[data-av="all"]');
await page.$eval("#av-scroll", (s) => { s.scrollTop = s.scrollHeight; });
await page.waitForFunction(() => !$("av-done").disabled);
check(true, "끝까지 내려 보면 '최종 검수 끝'을 누를 수 있음");
await page.click("#av-done");
check(/최종 검수를 마쳤습니다/.test(await page.textContent("#av-state")), "최종 검수 끝 표시");

// 조각에서 뺀 기록은 글자 기록에 남고 백업에도 들어간다
const bk = await page.evaluate(async () => {
  const g = pickedGlyph("가");
  await putGlyph({ ...g, aiSkip: [2] });
  const refs = await aiTrainRefs();
  const b = buildBackup();
  return { ref: refs.find((r) => r.char === "가").skip, backup: b.glyphs.find((x) => x.char === "가" && !x.ai).aiSkip };
});
check(JSON.stringify(bk.ref) === "[2]" && JSON.stringify(bk.backup) === "[2]", "조각에서 뺀 기록(aiSkip)이 AI 본보기와 백업에 들어감");
check(await page.evaluate(() => aiPlan([{ char: "각", skip: [2] }, { char: "가" }], new Set()).lack.includes("ㄱ(받침)")), "모든 본보기에서 뺀 조각은 '없는 조각'으로 셈");

check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
