// 검수 확인: 이상해 보이는 글자만 골라 하나씩 보여 주는지, 이상 없음·지우기·고치기·모두 건너뛰기,
// 확인한 글자는 다시 안 나오는지, 3단계 '이상한 글자 찾기', 처음 화면의 다음 할 일.
// 실행: node tests/run_review.mjs
import { createRequire } from "module";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");

// 1) 글자 판별만 먼저: 깨끗한 글자, 떨어진 점, 테두리 선, 끊긴 획, 떨어져 있지만 방향이 다른 두 획
const r = await page.evaluate(() => {
  const S = 128;
  const make = (draw) => { const c = document.createElement("canvas"); c.width = c.height = S; const x = c.getContext("2d"); x.fillStyle = "#16181a"; draw(x); const d = x.getImageData(0, 0, S, S).data, a = new Float32Array(S * S); for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255; return { a, s: S }; };
  const types = (al, ch = "가") => inspectGlyph(al, ch, "ai").map((i) => i.type).sort().join(",");
  const r = {
    clean: types(make((x) => { x.fillRect(30, 20, 10, 90); x.fillRect(60, 50, 50, 10); })),
    speck: types(make((x) => { x.fillRect(30, 20, 10, 90); x.fillRect(95, 100, 3, 3); })),
    line: types(make((x) => { x.fillRect(40, 30, 10, 70); x.fillRect(0, 0, 128, 2); })),
    brk: types(make((x) => { x.fillRect(30, 20, 10, 40); x.fillRect(30, 63, 10, 50); })),
    corner: types(make((x) => { x.fillRect(30, 20, 10, 60); x.fillRect(43, 82, 60, 10); })),
    dotOk: types(make((x) => { x.fillRect(50, 20, 10, 70); x.fillRect(53, 105, 4, 4); }), "!"),
    // 굵은 획 옆에 따로 떨어진 머리카락 같은 선, 굵은 획에서 삐져나온 가는 선
    hair: types(make((x) => { x.fillRect(30, 20, 10, 90); x.fillRect(60, 50, 50, 10); x.fillRect(60, 80, 45, 1.5); })),
    tail: types(make((x) => { x.fillRect(30, 20, 10, 90); x.fillRect(60, 50, 50, 10); x.fillRect(40, 100, 40, 1.5); })),
    // 가운데만 잠깐 가늘어진 획은 정상
    neck: types(make((x) => { x.fillRect(20, 60, 30, 10); x.fillRect(50, 64, 20, 2); x.fillRect(70, 60, 30, 10); x.fillRect(30, 20, 10, 40); })),
    allThin: types(make((x) => { x.fillRect(30, 20, 2, 90); x.fillRect(60, 50, 50, 2); })),
  };
  // 가는 선은 진짜 획일 수 있어 자동으로 지우지 않는다
  r.hairErasable = inspectGlyph(make((x) => { x.fillRect(30, 20, 10, 90); x.fillRect(60, 50, 50, 10); x.fillRect(60, 80, 45, 1.5); }), "가", "ai").some((i) => i.erasable);
  return r;
});
check(r.clean === "", `깨끗한 글자는 이상 없음 [${r.clean}]`);
check(r.speck === "speck", `떨어진 점 찾음 [${r.speck}]`);
check(r.line === "line", `테두리 선 찾음 [${r.line}]`);
check(r.brk === "break", `끊긴 획 찾음 [${r.brk}]`);
check(r.corner === "", `가깝지만 방향이 다른 두 획(ㄴ 모양)은 끊긴 획으로 보지 않음 [${r.corner}]`);
check(r.dotOk === "", `'!'의 점은 정상으로 봄 [${r.dotOk}]`);
check(r.hair === "thin", `따로 떨어진 너무 가는 선 찾음 [${r.hair}]`);
check(r.tail === "thin", `굵은 획에서 삐져나온 가는 선 찾음 [${r.tail}]`);
check(r.neck === "", `가운데만 잠깐 가늘어진 획은 정상 [${r.neck}]`);
check(r.allThin === "", `글자 전체를 가늘게 쓴 것은 정상 [${r.allThin}]`);
check(!r.hairErasable, "너무 가는 획은 자동으로 지우지 않음 (고치기로 손봄)");

// 2) AI 글자 5자: 깨끗(가), 점(나), 선(다), 끊김(라), 점(마)
await page.evaluate(async () => {
  const S = 128, png = (draw) => { const c = document.createElement("canvas"); c.width = c.height = S; const x = c.getContext("2d"); x.fillStyle = "#16181a"; draw(x); return c.toDataURL(); };
  const base = (x) => { x.fillRect(30, 20, 10, 90); x.fillRect(60, 50, 50, 10); };
  const rows = [
    ["각", png(base)],
    ["낙", png((x) => { base(x); x.fillRect(95, 100, 3, 3); })],
    ["닥", png((x) => { base(x); x.fillRect(0, 0, 128, 2); })],
    ["락", png((x) => { x.fillRect(30, 20, 10, 40); x.fillRect(30, 63, 10, 50); x.fillRect(60, 50, 50, 10); })],
    ["막", png((x) => { base(x); x.fillRect(100, 20, 3, 3); })],
  ];
  // 필수 글자는 모두 모인 상태 (깨끗한 글씨)
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(40, 30, 12, 100); x.fillRect(80, 60, 50, 12);
  await addGlyphs(REQUIRED.map((char) => ({ char, png: c.toDataURL(), page: 1 })));
  await tx("glyphs", "readwrite", (g) => { for (const [char, p] of rows) g.add({ char, png: p, page: 0, addedAt: 1, ai: true }); });
  await loadCollection(); renderAll(); showTab("home");
});
check(/자주 쓰는 글자 3자를 확인/.test(await page.textContent("#next-title")), `AI 글자가 생기면 다음 할 일은 자주 쓰는 AI 글자(낙·닥·막) 확인 (${await page.textContent("#next-title")})`);
check(await page.$eval("#tab-review .num", (e) => e.textContent) === "5" && await page.$eval("#tab-preview .num", (e) => e.textContent) === "6", "단계가 6개: 5 AI 글자 다듬기, 6 글꼴 만들기");
await page.click("#next-go");
await page.click("#rv-scan");
await page.waitForFunction(() => document.body.dataset.rvScanned !== undefined, null, { timeout: 60000 });
check(/이상해 보이는 글자 4자/.test(await page.textContent("#rv-state")), `검사: 5자 중 4자만 골라냄 (${await page.textContent("#rv-state")})`);
check(/3자는 떨어진 점/.test(await page.textContent("#rv-bulk-text")), "지우기만 하면 되는 글자 수 안내 (점·선 3자)");

// 3) 검수: 심한 것부터 (선 → 끊김 → 점 → 점). 고치기 창이 바로 열리고, 창 안에 '이상 없음'과 '저장하고 다음'
await page.click("#rv-start");
await page.waitForSelector("#editor:not([hidden])");
const shown = () => page.evaluate(() => document.body.dataset.rvChar);
const ready = (c) => page.waitForFunction((c) => !$("editor").hidden && ed.g && ed.g.char === c && document.body.dataset.rvChar === c, c);
await ready("닥");
check(/테두리 선/.test(await page.textContent("#ed-title")) && !(await page.isVisible("#review")), `검수 시작하면 고치기 창이 바로 열림: 처음은 테두리 선이 있는 '닥' (${await page.textContent("#ed-title")})`);
check(await page.isVisible("#rv-ok") && /저장하고 다음/.test(await page.textContent("#ed-save")) && await page.textContent("#rv-count") === "1 / 4", "고치기 창 안에 '이상 없음', '저장하고 다음' 단추와 진행(1 / 4)");
await page.click("#rv-erase");
check(await page.$eval("#rv-ok", (e) => e.disabled), "표시된 부분을 지우면(고친 내용이 생기면) '이상 없음'은 잠기고 '저장하고 다음'으로");
await page.click("#ed-save");
await ready("락");
const dak = await page.evaluate(async () => { const g = col.ai.get("닥"); return { orig: !!g.orig, reviewed: g.reviewed === hash(g.png), left: inspectGlyph(await glyphAlpha(g.png), "닥", "ai").length }; });
check(dak.orig && dak.reviewed && dak.left === 0, "저장하고 다음: 선이 지워진 채 저장·확인되고, 처음 모양 보관, 창을 닫지 않고 다음 글자로");
check(!(await page.isVisible("#rv-erase")), "끊긴 획은 자동으로 지울 수 없어서 '지우기' 단추가 숨음");
await page.click("#rv-ok");
await page.waitForFunction(() => document.body.dataset.rvChar !== "락");
check(await page.evaluate(() => col.ai.get("락").reviewed === hash(col.ai.get("락").png)), "이상 없음: 확인 표시하고 다음 글자로");
const third = await shown();
await ready(third);
// 연필로 한 칸 찍고 Enter → 저장하고 다음
await page.click("#ed-pencil");
const [tx0, ty0] = await page.evaluate(() => { const b = $("ed-canvas").getBoundingClientRect(); return [b.left + 5, b.top + 5]; });
await page.mouse.click(tx0, ty0);
await page.focus("#ed-canvas");
await page.keyboard.press("Enter");
await page.waitForFunction((c) => document.body.dataset.rvChar !== c, third);
check(await page.evaluate((c) => { const g = col.ai.get(c); return !!g.orig && g.reviewed === hash(g.png); }, third), "고친 뒤 Enter: 저장하고 다음 글자로");
const fourth = await shown();
await ready(fourth);
await page.click("#rv-prev");
await ready(third);
check(await shown() === third, "← 이전 글자로 돌아감");
await page.click("#rv-skip-all");
await page.click("#rv-skip-all");
await page.waitForFunction(() => document.body.dataset.rvDone === "1");
check(await page.$eval("#editor", (e) => e.hidden) && await page.isVisible("#rv-done"), "나머지 모두 건너뛰기 (한 번 더 눌러 확인) → 고치기 창이 닫히고 검수 끝");
await page.click("#rv-done-close");
await page.click("#tab-home");
check(/모든 글자를 한 번 훑어봐요/.test(await page.textContent("#next-title")) && /최종 검수/.test(await page.textContent("#next-btn")), "검수를 마치면(자주 쓰는 글자도 검수에서 확인됨) 다음 할 일은 모든 글자 최종 검수");
check(await page.evaluate(() => stepStates().find((s) => s.tab === "review").done), "5단계는 끝난 것으로 셈 (최종 검수는 해도 되고 안 해도 됨)");

// 4) 다시 검사하면 확인한 글자는 나오지 않는다
await page.click("#tab-review");
await page.evaluate(() => { delete document.body.dataset.rvScanned; });
await page.click("#rv-scan");
await page.waitForFunction(() => document.body.dataset.rvScanned !== undefined);
check(await page.evaluate(() => document.body.dataset.rvScanned) === "0", "다시 검사: 확인한 글자는 다시 나오지 않음");

// 5) 3단계: 직접 쓴 글자에서 이상한 글자 찾기
await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a";
  x.fillRect(40, 30, 12, 100); x.fillRect(80, 60, 50, 12); x.fillRect(140, 140, 3, 3);
  const d = document.createElement("canvas"); d.width = d.height = 160; const y = d.getContext("2d"); y.fillStyle = "#16181a"; y.fillRect(40, 30, 12, 100);
  await addGlyphs([{ char: "가", png: c.toDataURL(), page: 1 }, { char: "나", png: d.toDataURL(), page: 1 }]);
  for (const ch of ["가", "나"]) { const l = col.byChar.get(ch); await choose(ch, l[l.length - 1].id); }
  renderAll();
});
await page.click("#tab-status");
await page.evaluate(() => { delete document.body.dataset.rvScanned; delete document.body.dataset.rvDone; });
await page.click("#rv-hand");
await ready("가");
check(await page.textContent("#rv-mode") === "직접 쓴 글자 검수" && await shown() === "가", "3단계 '이상한 글자 찾기': 점이 있는 '가'만 골라 고치기 창을 엶");
await page.focus("#ed-canvas");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.body.dataset.rvDone === "1");
check(await page.$eval("#rv-done-next", (e) => e.hidden), "직접 쓴 글자 검수가 끝나면 '글꼴 만들러 가기' 대신 닫기만");
await page.keyboard.press("Escape");
check(await page.$eval("#review", (e) => e.hidden), "Esc로 검수 창 닫기");

// 6) 백업에 확인 표시가 담긴다
const bk = await page.evaluate(() => buildBackup().glyphs.filter((g) => g.reviewed).length);
check(bk >= 5, `백업 파일에 확인 표시 ${bk}개`);

check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
