// 글자를 칸 가운데에 두기 확인: 칸 선을 넘은 획 끝 살리기, 옆 칸 글씨·안내 글자 빼기, 크기 그대로,
// 이미 모은 글자 모두 가운데로 옮기기, 고치기의 '가운데로'.
// 실행: node tests/run_center.mjs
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

// 1) 사진에서 떠 온 칸을 흉내 낸다: 종이, 칸 선, 안내 글자, 오른쪽으로 치우쳐 칸 선을 넘은 글씨, 옆 칸에서 넘어온 획
const r = await page.evaluate(() => {
  const W = WIN, mm = (v) => v * GPX, m0 = mm(MARGIN), m1 = mm(MARGIN + L.cell);
  const c = document.createElement("canvas"); c.width = c.height = W;
  const x = c.getContext("2d");
  x.fillStyle = "rgb(235,235,230)"; x.fillRect(0, 0, W, W);
  // 칸 선 (0.3mm, 진한 회색)
  x.strokeStyle = "rgb(70,70,70)"; x.lineWidth = mm(0.3);
  x.strokeRect(m0, m0, m1 - m0, m1 - m0);
  // 옆 칸(오른쪽, 아래) 칸 선도 조금 보인다
  // 안내 글자 (중간 회색 작은 글자)
  x.fillStyle = "rgb(111,111,111)"; x.font = `${mm(3.2)}px sans-serif`; x.fillText("가", m0 + mm(1), m0 + mm(3.8));
  // 글씨: 오른쪽으로 치우친 세로 획, 칸 오른쪽 선을 2mm 넘어간 가로 획
  x.strokeStyle = "rgb(25,25,25)"; x.lineWidth = mm(0.8); x.lineCap = "round";
  x.beginPath(); x.moveTo(m0 + mm(11), m0 + mm(5)); x.lineTo(m0 + mm(11), m0 + mm(14)); x.stroke();          // 세로 획
  x.beginPath(); x.moveTo(m0 + mm(8), m0 + mm(9)); x.lineTo(m1 + mm(2), m0 + mm(9)); x.stroke();            // 선을 넘는 가로 획
  // 옆 칸(아래) 글씨가 칸 선을 1mm 넘어 들어옴
  x.beginPath(); x.moveTo(m0 + mm(3), m1 + mm(4)); x.lineTo(m0 + mm(3), m1 - mm(1)); x.stroke();
  const d = x.getImageData(0, 0, W, W).data, v = new Uint8Array(W * W);
  for (let i = 0; i < v.length; i++) v[i] = d[i * 4];
  const cell = cutRaw(v, 0.62), s = cell.s;
  let x0 = s, y0 = s, x1 = -1, y1 = -1;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (cell.a[y * s + x] > 0.5) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { s, empty: cell.empty, w: x1 - x0 + 1, h: y1 - y0 + 1, cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2, px: GPX,
           wantW: mm(2 + L.cell - 8) + mm(0.8), wantH: mm(9) + mm(0.8) };
});
check(!r.empty && r.s === 160, "잘린 글자 그림은 160×160");
check(Math.abs(r.cx - 80) <= 1 && Math.abs(r.cy - 80) <= 1, `글씨 상자의 가운데가 그림 가운데 (${r.cx}, ${r.cy})`);
check(Math.abs(r.w - r.wantW) <= 4, `칸 선을 넘은 가로 획 끝까지 살아 있음 (폭 ${r.w}px, 기대 약 ${Math.round(r.wantW)}px)`);
check(Math.abs(r.h - r.wantH) <= 4, `옆 칸에서 넘어온 획과 안내 글자는 빠짐 (높이 ${r.h}px, 기대 약 ${Math.round(r.wantH)}px)`);
check(Math.abs(r.px - 160 / 16.2) < 1e-9, "크기 기준은 예전과 같음 (칸 안쪽 16.2mm = 160px)");

// 2) 이미 모은 글자 모두 가운데로: 왼쪽 위로 치우친 글자 2개, 손으로 고친 글자 1개
await page.evaluate(async () => {
  const bar = (x0, y0) => { const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(x0, y0, 20, 60); return c.toDataURL(); };
  await addGlyphs([{ char: "가", png: bar(10, 10), page: 1 }, { char: "나", png: bar(100, 90), page: 1 }]);
  await addGlyphs([{ char: "다", png: bar(5, 5), page: 1 }]);
  const g = col.byChar.get("다")[0];
  await tx("glyphs", "readwrite", (st) => st.put({ ...g, orig: g.png }));  // 손으로 고친 글자
  await loadCollection(); showTab("status"); renderAll();
});
const box = (ch) => page.evaluate(async (ch) => { const al = await glyphAlpha(pickedGlyph(ch).png); return centerOffset(al.a, al.s); }, ch);
await page.click("#center-all");
check(/한 번 더/.test(await page.textContent("#center-all")), "모두 가운데로: 한 번 더 눌러 확인");
await page.click("#center-all");
await page.waitForFunction(() => document.body.dataset.centered !== undefined);
const [ga, na, da] = [await box("가"), await box("나"), await box("다")];
check(ga[0] === 0 && ga[1] === 0 && na[0] === 0 && na[1] === 0, "치우친 글자 '가', '나'가 가운데로 옮겨짐");
check(da[0] !== 0 || da[1] !== 0, "손으로 고친 '다'는 그대로");
check(/2개를 가운데로 옮겼습니다.*손으로 고친 1개/.test(await page.textContent("#center-msg")), `안내: ${await page.textContent("#center-msg")}`);
const sizeSame = await page.evaluate(async () => { const al = await glyphAlpha(pickedGlyph("가").png); let n = 0; for (const v of al.a) if (v > 0.5) n++; return n; });
check(sizeSame === 20 * 60, `크기는 그대로 (잉크 ${sizeSame}px)`);
// 옮긴 글자는 '처음 자른 모양으로' 되돌릴 수 있고, 다시 눌러도 또 옮기지 않는다
check(await page.evaluate(() => !!pickedGlyph("가").orig && pickedGlyph("가").centered === true), "옮긴 글자는 처음 모양을 보관");
await page.click("#center-all"); await page.click("#center-all");
await page.waitForFunction(() => /0개를 가운데로/.test(document.getElementById("center-msg").textContent));
check(true, "한 번 더 해도 이미 가운데인 글자는 그대로");

// 3) 고치기의 '가운데로'
await page.click('.cell[aria-label^="다,"]');
await page.locator("#detail-list .cand").first().getByRole("button", { name: "고치기" }).click();
await page.waitForSelector("#editor:not([hidden])");
await page.click("#ed-center");
const off = await page.evaluate(() => { const c = ed.data, d = c.getContext("2d").getImageData(0, 0, 160, 160).data, a = new Float32Array(160 * 160); for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255; return centerOffset(a, 160); });
check(off[0] === 0 && off[1] === 0, "고치기의 '가운데로': 글자가 가운데로 옮겨짐");
await page.click("#ed-save");
await page.waitForSelector("#editor[hidden]", { state: "attached" });
check(await page.evaluate(() => pickedGlyph("다").centered === false && !!pickedGlyph("다").orig), "고쳐서 저장한 글자는 '손으로 고친 글자'로 표시");

check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
