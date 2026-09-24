// 여러 장 중 고르기와 칸 단위 고치기 확인.
// 실행: node tests/run_editor.mjs  (사진 없이 그림을 직접 넣어 본다)
import { createRequire } from "module";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 820, height: 1200 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");

// 1) 같은 글자를 세 번 써서 올린 것처럼 후보를 넣는다 (가, 나, 다 각 3개, 굵기가 다른 세로 막대)
await page.evaluate(async () => {
  const bar = (w) => { const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(80 - w / 2, 30, w, 100); return c.toDataURL(); };
  for (const w of [10, 20, 30]) await addGlyphs(["가", "나", "다"].map((char) => ({ char, png: bar(w), page: 1 })));
  showTab("status"); renderAll();
});
check(await page.$eval("#n-choice", (e) => +e.textContent) === 3, "후보가 여럿인 글자 3자가 '고를 글자'로 잡힘");

// 2) '차례로 고르기' → 첫 고를 글자가 열리고, 고르면 다음 글자로 넘어간다
await page.click("#go-choice");
await page.waitForSelector("#detail:not([hidden])");
const t1 = await page.textContent("#detail-title");
check(/"가" 후보 3개/.test(t1), `차례로 고르기: 첫 글자 열림 (${t1})`);
await page.locator("#detail-list .cand").nth(1).getByRole("button", { name: "이걸로 쓰기" }).click();
await page.waitForFunction(() => /"나"/.test(document.getElementById("detail-title").textContent));
check(true, "'가'를 고르자 바로 '나'로 넘어감");
// 숫자 키로 고르기
await page.keyboard.press("3");
await page.waitForFunction(() => /"다"/.test(document.getElementById("detail-title").textContent));
check(await page.$eval("#n-choice", (e) => +e.textContent) === 1, "숫자 키 3으로 '나'를 고르고 '다'로 넘어감, 남은 고를 글자 1");
const picked = await page.evaluate(() => ["가", "나"].map((c) => col.byChar.get(c).indexOf(pickedGlyph(c))));
check(picked[0] === 1 && picked[1] === 2, `고른 후보가 그대로 저장됨 (가 ${picked[0] + 1}번, 나 ${picked[1] + 1}번)`);
await page.keyboard.press("1");
await page.waitForFunction(() => document.getElementById("n-choice").textContent === "0");
check(await page.$eval("#detail-next", (e) => e.hidden) && /모두 골랐습니다/.test(await page.textContent("#detail-left")), "모두 고르면 '다음' 단추가 사라지고 안내가 바뀜");

// 3) 칸 단위 고치기: '다'를 연다
await page.locator("#detail-list .cand").first().getByRole("button", { name: "고치기" }).click();
await page.waitForSelector("#editor:not([hidden])");
await page.waitForTimeout(800);
const px = (x, y) => page.evaluate(([x, y]) => ed.data.getContext("2d").getImageData(x, y, 1, 1).data[3], [x, y]);
// 화면에서 칸 (x, y)의 가운데 위치
const at = (x, y) => page.evaluate(([x, y]) => { const b = $("ed-canvas").getBoundingClientRect(), S = ed.data.width; return [b.left + (x + 0.5) * b.width / S, b.top + (y + 0.5) * b.height / S]; }, [x, y]);
const tap = async (x, y) => { const [cx, cy] = await at(x, y); await page.mouse.click(cx, cy); };

check(await page.$eval("#ed-pencil", (e) => e.getAttribute("aria-pressed")) === "true", "처음 도구는 연필");
check(!(await page.isVisible("#ed-rv")) && !(await page.isVisible("#rv-ok")) && (await page.textContent("#ed-save")).trim() === "저장", "검수가 아닐 때는 검수 막대와 '이상 없음'이 없고 단추는 '저장'");
// 굵기 1칸으로 칸 하나 찍기
await page.$eval("#ed-size", (e) => { e.value = "1"; e.dispatchEvent(new Event("input")); });
await tap(20, 20);
check(await px(20, 20) === 255 && await px(21, 20) === 0 && await px(19, 20) === 0 && await px(20, 21) === 0, "연필 1칸: 누른 칸 하나만 칠해지고 옆 칸은 그대로");

// 확대: 8배까지
for (let i = 0; i < 6; i++) await page.click("#ed-zoom-in");
check(await page.textContent("#ed-zoom-val") === "8배", "확대 단추로 8배");
const per = await page.evaluate(() => $("ed-canvas").getBoundingClientRect().width / ed.data.width);
check(per >= 20, `8배에서 한 칸이 화면에서 ${per.toFixed(1)}px (칸이 보일 만큼 큼)`);
// 확대한 상태에서 보이는 가운데 칸을 찍는다
const [vx, vy] = await page.evaluate(() => { const w = $("ed-wrap").getBoundingClientRect(), c = $("ed-canvas").getBoundingClientRect(), S = ed.data.width; return [Math.floor((w.left + w.width / 2 - c.left) / c.width * S), Math.floor((w.top + w.height / 2 - c.top) / c.height * S)]; });
check(Math.abs(vx - 80) <= 2 && Math.abs(vy - 80) <= 2, `확대해도 가운데(${vx}, ${vy})를 보고 있음`);
await page.click("#ed-eraser");
await tap(80, 80);
check(await px(80, 80) === 0 && await px(80, 79) === 255, "지우개 1칸: 막대 가운데 칸 하나만 지워짐");

// 이동 도구로 끌면 화면이 옮겨지고 그림은 그대로
await page.click("#ed-hand");
const s0 = await page.evaluate(() => $("ed-wrap").scrollLeft);
const before = await page.evaluate(() => ed.hist.length);
const [cx, cy] = await at(80, 80);
await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 120, cy, { steps: 5 }); await page.mouse.up();
const s1 = await page.evaluate(() => $("ed-wrap").scrollLeft);
check(s1 < s0 - 100 && await page.evaluate(() => ed.hist.length) === before, `이동: 화면이 옮겨지고(${s0}→${s1}) 그림은 안 바뀜`);

// 되돌리기, 다시 하기 (Ctrl+Z, Ctrl+Y)
await page.keyboard.press("Control+z");
check(await px(80, 80) === 255, "Ctrl+Z: 지운 칸이 돌아옴");
await page.keyboard.press("Control+y");
check(await px(80, 80) === 0, "Ctrl+Y: 다시 지워짐");

// 연필로 선 긋기: 끊김 없이 이어진 칸
for (let i = 0; i < 6; i++) await page.click("#ed-zoom-out");
await page.keyboard.press("b");
await page.$eval("#ed-size", (e) => { e.value = "2"; e.dispatchEvent(new Event("input")); });
const [ax, ay] = await at(10, 140), [bx, by] = await at(150, 150);
await page.mouse.move(ax, ay); await page.mouse.down(); await page.mouse.move(bx, by, { steps: 3 }); await page.mouse.up();
const gaps = await page.evaluate(() => { const d = ed.data.getContext("2d").getImageData(0, 0, 160, 160).data; let g = 0; for (let x = 11; x < 150; x++) { let any = false; for (let y = 135; y < 155; y++) if (d[(y * 160 + x) * 4 + 3] === 255) any = true; if (!any) g++; } return g; });
check(gaps === 0, `연필로 빠르게 그어도 선이 끊기지 않음 (빈 세로줄 ${gaps})`);
check(await page.evaluate(() => { const d = ed.data.getContext("2d").getImageData(0, 0, 160, 160).data; for (let i = 3; i < d.length; i += 4) if (d[i] !== 0 && d[i] !== 255) return false; return true; }), "연필과 지우개는 흐린 가장자리를 만들지 않음 (칸은 칠하거나 비우거나)");

// 경도: 펜과 지우개에만 있고, 낮추면 가장자리가 부드럽게 흐려진다
check(await page.$eval("#ed-hard-field", (e) => e.hidden), "연필에는 경도 슬라이더가 없음");
await page.click("#ed-pen");
check(!(await page.$eval("#ed-hard-field", (e) => e.hidden)) && /100%/.test(await page.textContent("#ed-hard-val")), "펜을 고르면 경도 슬라이더가 보임 (처음 100%)");
await page.evaluate(() => { const x = ed.data.getContext("2d"); x.clearRect(26, 0, 54, 40); x.fillStyle = "rgb(22,24,26)"; x.fillRect(100, 20, 30, 30); });
const setRange = (id, v) => page.$eval(id, (e, v) => { e.value = String(v); e.dispatchEvent(new Event("input")); }, v);
await setRange("#ed-size", 4);
const line = async (y, back) => { const [a1, a2] = await at(30, y), [b1, b2] = await at(70, y); await page.mouse.move(a1, a2); await page.mouse.down(); await page.mouse.move(b1, b2, { steps: 4 }); if (back) await page.mouse.move(a1, a2, { steps: 4 }); await page.mouse.up(); };
const column = (x, y0, y1) => page.evaluate(([x, y0, y1]) => [...ed.data.getContext("2d").getImageData(x, y0, 1, y1 - y0).data].filter((_, i) => i % 4 === 3), [x, y0, y1]);
const mid = (col) => col.filter((v) => v > 0 && v < 255).length;
await line(8);
const hardCol = await column(50, 0, 17);
await setRange("#ed-hard", 0);
check(/0%/.test(await page.textContent("#ed-hard-val")), "경도를 0%로 낮춤");
await line(26);
const softCol = await column(50, 18, 36);
check(Math.max(...softCol) >= 240 && mid(softCol) > mid(hardCol) + 2, `경도 0%: 가운데는 진하고 가장자리는 흐림 (흐린 칸 ${mid(softCol)}개, 100%일 때 ${mid(hardCol)}개)`);
const softBack = await (async () => { await page.evaluate(() => ed.data.getContext("2d").clearRect(26, 18, 54, 18)); await line(26, true); return column(50, 18, 36); })();
check(softBack.every((v, i) => Math.abs(v - softCol[i]) <= 1), "부드러운 펜으로 같은 곳을 오가도 한 번 그은 것보다 진해지지 않음");
await page.click("#ed-eraser");
check(!(await page.$eval("#ed-hard-field", (e) => e.hidden)), "지우개에도 경도 슬라이더가 보임");
await setRange("#ed-size", 8); await setRange("#ed-hard", 30);
await tap(115, 35);
const er = await column(115, 26, 45);
check(er[9] === 0 && er.some((v) => v > 0 && v < 255), "부드러운 지우개: 가운데는 지워지고 가장자리는 옅어짐");
await page.keyboard.press("Control+z");
check(await px(115, 35) === 255, "부드러운 지우개도 Ctrl+Z로 되돌림");
await setRange("#ed-hard", 100);
await page.click("#ed-pencil");

// 실제 크기 미리보기가 따라 바뀜
check(await page.evaluate(() => $("ed-mini-l").src === ed.data.toDataURL("image/png")), "실제 크기 미리보기가 지금 그림과 같음");

// 겹쳐 보기를 켜도 저장되는 그림에는 섞이지 않는다
await page.check("#ed-onion");
await page.click("#ed-save");
await page.waitForSelector("#editor[hidden]", { state: "attached" });
const saved = await page.evaluate(async () => {
  const g = pickedGlyph("다"), img = new Image(); img.src = g.png; await img.decode();
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, 160, 160).data; let red = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] > 100) red++;
  return { a2020: x.getImageData(20, 20, 1, 1).data[3], a8080: x.getImageData(80, 80, 1, 1).data[3], red, orig: !!g.orig };
});
check(saved.a2020 === 255 && saved.a8080 === 0 && saved.red === 0 && saved.orig, "저장: 고친 칸이 그대로 남고, 겹쳐 보기 색은 섞이지 않으며, 처음 모양도 보관됨");

// 다시 열면 '처음 자른 모양으로' 되돌릴 수 있다
await page.locator("#detail-list .cand").first().getByRole("button", { name: "고치기" }).click();
await page.waitForSelector("#editor:not([hidden])");
check(!(await page.$eval("#ed-reset", (e) => e.hidden)), "다시 열면 '처음 자른 모양으로' 단추가 보임");
await page.click("#ed-reset");
check(await px(20, 20) === 0 && await px(80, 80) === 255, "'처음 자른 모양으로': 고치기 전 그림으로 돌아감");

// 글자 옮기기: 1배에서 끌면 글자 전체가 옮겨지고, 화살표 키로 한 칸씩 옮긴다
const bbox = () => page.evaluate(() => { const d = ed.data.getContext("2d").getImageData(0, 0, 160, 160).data; let x0 = 160, y0 = 160; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (d[(y * 160 + x) * 4 + 3] > 128) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); } return [x0, y0]; });
while ((await page.textContent("#ed-zoom-val")) !== "1배") await page.click("#ed-zoom-out");
await page.click("#ed-hand");
check(/확대\(\+\)한 뒤에/.test(await page.textContent("#ed-note")), "1배에서 화면 옮기기를 고르면 확대해야 한다는 안내가 나옴");
await page.click("#ed-move");
check(await page.textContent("#ed-note") === "", "글자 옮기기를 고르면 안내가 사라짐");
const [bx0, by0] = await bbox();
const [mx, my] = await at(80, 80), [nx, ny] = await at(92, 75);
await page.mouse.move(mx, my); await page.mouse.down(); await page.mouse.move(nx, ny, { steps: 6 }); await page.mouse.up();
const [bx1, by1] = await bbox();
check(bx1 - bx0 === 12 && by1 - by0 === -5, `글자 옮기기: 끈 만큼 글자 전체가 옮겨짐 (오른쪽 ${bx1 - bx0}, 위 ${by0 - by1}칸)`);
await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowDown");
const [bx2, by2] = await bbox();
check(bx2 - bx1 === -2 && by2 - by1 === 1, "화살표 키로 한 칸씩 옮겨짐 (왼쪽 2, 아래 1)");
await page.click("#ed-right");
check((await bbox())[0] - bx2 === 1, "→ 단추로 오른쪽 한 칸");
await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
const [bx3, by3] = await bbox();
check(bx3 === bx0 && by3 === by0, "되돌리기로 옮기기 전 자리로 돌아옴");

// 휴대폰 폭에서 8배로 확대해도 화면이 옆으로 넘치지 않는다 (확대한 그림은 편집 틀 안에서만 움직인다)
await page.setViewportSize({ width: 390, height: 844 });
for (let i = 0; i < 6; i++) await page.click("#ed-zoom-in");
const sw = await page.evaluate(() => [document.documentElement.scrollWidth, $("ed-wrap").clientWidth]);
check(sw[0] <= 390 && sw[1] < 390, `휴대폰 폭에서 확대해도 옆으로 넘치지 않음 (문서 폭 ${sw[0]}, 편집 틀 ${sw[1]})`);

// 4) AI가 만든 글자 고치기
await page.setViewportSize({ width: 820, height: 1200 });
const fs = await import("fs"), os = await import("os");
await page.evaluate(async () => {
  const blob = (w) => { const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(40, 40, w, 80); return c.toDataURL(); };
  await tx("glyphs", "readwrite", (g) => { g.add({ char: "뷁", png: blob(60), page: 0, addedAt: 1, ai: true }); g.add({ char: "쀍", png: blob(70), page: 0, addedAt: 1, ai: true }); });
  await loadCollection(); $("ed-cancel").click(); renderAll();
});
check(!(await page.$eval("#ai-edit", (e) => e.hidden)) && await page.$eval("#ai-fixed-row", (e) => e.hidden), "AI 글자가 있으면 'AI 글자 고치기' 칸이 보이고, 고친 글자 목록은 아직 비어 있음");
// 미리보기에서 파란 밑줄 글자를 눌러 고친다
await page.click("#tab-preview");
await page.fill("#pv-text", "다뷁");
await page.dispatchEvent("#pv-text", "input");
await page.waitForFunction(() => document.querySelector('#pv-out .ai[aria-label="AI 글자 뷁 고치기"]'), null, { timeout: 60000 });
await page.click('#pv-out .ai[aria-label="AI 글자 뷁 고치기"]');
await page.waitForSelector("#editor:not([hidden])");
check(/"뷁" 고치기 \(AI가 만든 글자\)/.test(await page.textContent("#ed-title")), "미리보기의 파란 밑줄 '뷁'을 누르면 AI 글자 편집이 열림");
await page.waitForTimeout(800);
await page.click("#ed-pencil");
await page.$eval("#ed-size", (e) => { e.value = "3"; e.dispatchEvent(new Event("input")); });
await tap(10, 10);
await page.click("#ed-save");
await page.waitForSelector("#editor[hidden]", { state: "attached" });
check(await page.$eval('[data-panel="preview"]', (e) => !e.hidden), "저장하면 미리보기 탭으로 돌아옴");
const aiSaved = await page.evaluate(() => { const g = col.ai.get("뷁"); return { orig: !!g.orig, ai: g.ai, n: col.ai.size, own: col.byChar.has("뷁") }; });
check(aiSaved.orig && aiSaved.ai && aiSaved.n === 2 && !aiSaved.own, "고친 AI 글자는 AI 글자로 남고(직접 쓴 글자로 바뀌지 않음), 처음 모양도 보관됨");
await page.waitForFunction(() => document.body.dataset.pvReady === String(colVersion), null, { timeout: 60000 });
check(true, "고친 뒤 미리보기 글꼴이 다시 만들어짐");
// AI로 채우기 화면: 고친 AI 글자 목록, 글자를 적어 찾기
await page.click("#tab-ai");
check(await page.$eval("#ai-fixed", (e) => e.textContent) === "뷁", "'고친 AI 글자' 목록에 뷁");
await page.fill("#ai-edit-char", "없");
await page.click("#ai-edit-go");
check(/AI가 만든 글자에 없습니다/.test(await page.textContent("#ai-edit-msg")), "AI 글자에 없는 글자를 적으면 안내");
await page.fill("#ai-edit-char", "쀍");
await page.press("#ai-edit-char", "Enter");
await page.waitForSelector("#editor:not([hidden])");
check(/"쀍" 고치기/.test(await page.textContent("#ed-title")), "글자를 적고 Enter로 AI 글자 '쀍' 편집이 열림");
await page.click("#ed-cancel");
// 백업: 고친 모양과 처음 모양이 함께 담기고, 새로 만든 AI 글자 파일을 다시 넣어도 고친 글자는 덮이지 않는다
const bk = await page.evaluate(() => buildBackup().glyphs.find((g) => g.char === "뷁"));
check(bk && bk.ai && bk.orig && bk.png !== bk.orig, "백업 파일에 고친 AI 글자와 처음 모양이 함께 담김");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hfm-ed-"));
const fresh = path.join(dir, "ai.json");
fs.writeFileSync(fresh, JSON.stringify({ format: "handwriting-font-maker-backup", version: 1, glyphs: [
  { char: "뷁", png: bk.orig, ai: true }, { char: "쀍", png: bk.orig, ai: true }] }));
await page.click("#tab-backup");
await page.setInputFiles("#backup-file", fresh);
await page.waitForFunction(() => /불러왔습니다/.test(document.getElementById("backup-msg").textContent));
const after2 = await page.evaluate(() => ({ png: col.ai.get("뷁").png, orig: !!col.ai.get("뷁").orig, other: col.ai.get("쀍").png }));
check(after2.png === bk.png && after2.orig && after2.other === bk.orig, "새 AI 글자 파일을 넣어도 고친 '뷁'은 그대로, 안 고친 '쀍'은 새것으로 바뀜");
check(/고친 AI 글자 1자는 고친 그대로/.test(await page.textContent("#backup-msg")), "불러오기 안내에 고친 그대로 둔 글자 수가 나옴");

check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
