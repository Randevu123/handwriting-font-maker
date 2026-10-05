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
// 특수문자 칸 "“"와 "#"을 비워 두어, 옅게 찍힌 이름(소괄호 안)이 글자로 잘리지 않는지도 본다
const BLANK = [4, 17, 33, CHARS.indexOf("2"), CHARS.indexOf("Z"), CHARS.indexOf("q"), CHARS.indexOf("“"), CHARS.indexOf("#")];
// 마지막 장 빈 칸: 첫째·둘째 칸에만 "가", "씨"를 써 두었다 (make_photos.mjs BLANK_WRITE)
const BLANK_CELLS = Array.from({ length: L.blank || 0 }, (_, k) => CHARS.length + k);
const EMPTY = [...BLANK, ...BLANK_CELLS.slice(2)];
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
  const want = local(EMPTY, pg);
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
// 종이가 휘어 칸 선·가운데 점선이 선 자리를 벗어나 남아도 글자로 자르지 않고, 곧은 펜 획(-, _, ㄱ)은 남긴다
{
  const r = await page.evaluate(() => {
    const W = WIN, mm = GPX, m0 = MARGIN * mm, m1 = (MARGIN + L.cell) * mm;
    const make = (draw) => { const v = new Uint8Array(W * W).fill(200); draw((x0, y0, x1, y1, g) => { for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) if (x >= 0 && y >= 0 && x < W && y < W) v[y * W + x] = g; }); return v; };
    // 인쇄된 선: 회색(80), 0.3mm, 칸 선에서 1.5mm 어긋남 + ㄷ 모양 모서리 + 가운데 점선
    const grid = (f) => { const o = 1.5 * mm, t = 0.3 * mm; f(m0 + o, m0, m0 + o + t, m1, 80); f(m0, m0 + o, m1, m0 + o + t, 80); f(m1 - o, m0, m1 - o + t, m1, 80);
      for (let y = m0 + 2 * mm; y < m1 - 2 * mm; y += 2 * mm) f((m0 + m1) / 2 + mm, y, (m0 + m1) / 2 + mm + t, y + mm, 110); };
    const thr = +$("thr").value / 100;
    const onlyGrid = cutRaw(make(grid), thr).empty;
    const dash = cutRaw(make((f) => { grid(f); f(m0 + 4 * mm, (m0 + m1) / 2 + 1 * mm, m1 - 4 * mm, (m0 + m1) / 2 + 1.9 * mm, 30); }), thr);
    const giyeok = cutRaw(make((f) => { grid(f); f(m0 + 3 * mm, m0 + 5 * mm, m1 - 5 * mm, m0 + 5.9 * mm, 25); f(m1 - 5.9 * mm, m0 + 5 * mm, m1 - 5 * mm, m1 - 3 * mm, 25); }), thr);
    return { onlyGrid, dash: !dash.empty, giyeok: !giyeok.empty };
  });
  report(r.onlyGrid, "휜 종이: 어긋난 칸 선·모서리·가운데 점선만 있는 칸은 빈칸");
  report(r.dash && r.giyeok, `휜 종이: 곧은 펜 획 '-'와 'ㄱ'은 남김 (${r.dash}, ${r.giyeok})`);
}
// 스캔 앱처럼 칸 선이 펜만큼 진하고, 종이가 휘어 칸 선이 1.2mm 어긋난 칸 (실제 사진)
// + 세로획을 길게 내려 써서 아래 칸 글씨와 이어진 경우: 칸 선은 지우고, 이 칸 글씨는 살리고, 아래 칸 글씨는 넣지 않는다
{
  const r = await page.evaluate(() => {
    const W = WIN, mm = GPX, m0 = MARGIN * mm, m1 = (MARGIN + L.cell) * mm, o = 1.2 * mm, t = 0.35 * mm;
    const v = new Uint8Array(W * W).fill(205);
    const f = (x0, y0, x1, y1) => { for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) if (x >= 0 && y >= 0 && x < W && y < W) v[y * W + x] = 10; };
    for (const g of [m0, m1]) { f(g + o, 0, g + o + t, W); f(0, g + o, W, g + o + t); }
    // 이 칸 글씨: ㅇ 비슷한 네모 + 칸 아래로 길게 내려가 아래 칸 글씨에 닿는 세로획
    const cx = (m0 + m1) / 2 + o;
    f(cx - 5 * mm, m0 + o + 4 * mm, cx - 1 * mm, m0 + o + 5 * mm); f(cx - 5 * mm, m0 + o + 9 * mm, cx - 1 * mm, m0 + o + 10 * mm);
    f(cx - 5 * mm, m0 + o + 4 * mm, cx - 4 * mm, m0 + o + 10 * mm); f(cx - 2 * mm, m0 + o + 4 * mm, cx - 1 * mm, m0 + o + 10 * mm);
    f(cx + 2 * mm, m0 + o + 2 * mm, cx + 3 * mm, W);
    // 아래 칸 글씨: 세로획과 이어진 가로획
    f(cx - 6 * mm, m1 + o + 2.5 * mm, cx + 6 * mm, m1 + o + 3.5 * mm);
    const out = cutRaw(v, +$("thr").value / 100);
    let y0 = 1e9, y1 = -1, x0 = 1e9, x1 = -1;
    for (let i = 0; i < out.a.length; i++) if (out.a[i] > 0.5) { const x = i % out.s, y = (i - x) / out.s; y0 = Math.min(y0, y); y1 = Math.max(y1, y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
    return { empty: out.empty, w: (x1 - x0 + 1) / mm, h: (y1 - y0 + 1) / mm };
  });
  report(!r.empty && r.h > 12, `어긋난 진한 칸 선 + 아래 칸과 이어진 긴 획: 이 칸 글씨를 긴 세로획까지 살림 (높이 ${r.h.toFixed(1)}mm, 예전엔 ㅇ만 6mm)`);
  report(r.w < 11 && r.h < 18, `칸 선과 아래 칸 글씨는 넣지 않음 (글씨 너비 ${r.w.toFixed(1)}mm, 높이 ${r.h.toFixed(1)}mm)`);
}
// 옆 칸 글씨의 긴 획이 넘어와 이 칸 글씨에 닿은 경우: 칸 밖에서 멀리(2.5mm 넘게) 뻗은 조각은 넣지 않고,
// 칸 선을 조금(1mm) 넘었다 끝나는 이 칸 획 끝은 살린다
{
  const r = await page.evaluate(() => {
    const W = WIN, mm = GPX, m0 = MARGIN * mm, m1 = (MARGIN + L.cell) * mm;
    const run = (extra) => {
      const v = new Uint8Array(W * W).fill(205);
      const f = (x0, y0, x1, y1) => { for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) if (x >= 0 && y >= 0 && x < W && y < W) v[y * W + x] = 10; };
      const cy = (m0 + m1) / 2;
      f(m0 + 4 * mm, cy - 0.5 * mm, m1 - 4 * mm, cy + 0.5 * mm); f((m0 + m1) / 2, m0 + 4 * mm, (m0 + m1) / 2 + 1 * mm, m1 - 4 * mm);
      extra(f, cy);
      const out = cutRaw(v, +$("thr").value / 100);
      let x0 = 1e9, x1 = -1;
      for (let i = 0; i < out.a.length; i++) if (out.a[i] > 0.5) { const x = i % out.s; x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
      return (x1 - x0 + 1) / mm;
    };
    // 왼쪽 칸에서 넘어온 긴 가로획: 칸 밖 4mm부터 이 칸 글씨까지
    const far = run((f, cy) => f(m0 - 4 * mm, cy - 0.5 * mm, m0 + 4 * mm, cy + 0.5 * mm));
    // 이 칸 가로획이 칸 선을 1mm 넘어 끝남
    const tip = run((f, cy) => f(m0 - 1 * mm, cy - 0.5 * mm, m0 + 4 * mm, cy + 0.5 * mm));
    return { far, tip };
  });
  report(r.far < 14.2, `옆 칸에서 넘어온 긴 획은 칸 선에서 끊음 (너비 ${r.far.toFixed(1)}mm, 칸 선 안쪽만이면 13.5mm)`);
  report(r.tip > 14.6, `칸 선을 1mm 넘은 이 칸 획 끝은 살림 (너비 ${r.tip.toFixed(1)}mm, 다 살리면 15mm)`);
}
// 빈 칸에 쓴 글자: 무슨 글자인지 적어야 넣는다
{
  await upload(["p4-tilted"]);
  const n = await page.$$eval(".blank-in", (l) => l.length);
  report(n === 2, `마지막 장 빈 칸에 쓴 글자 ${n}개를 따로 보여 줌 (기대 2)`);
  report(/무슨 글자인지 아직 적지 않아서/.test(await page.textContent("#save-note")), "적기 전에는 넣지 않는다고 안내");
  const ins = await page.$$(".blank-in");
  await ins[0].fill("가");
  await ins[1].fill("뷁");
  const st = await page.$$eval(".blank-item", (l) => l.map((e) => e.dataset.state).join(","));
  report(st === "ok,bad", `양식에 있는 글자는 통과, 없는 글자는 빨간 테두리 [${st}]`);
  const before = await page.evaluate(() => (col.byChar.get("가") || []).length);
  await page.click("#save-cuts");
  await page.waitForFunction(() => /넣었습니다/.test(document.getElementById("save-note").textContent));
  const after = await page.evaluate(() => (col.byChar.get("가") || []).length);
  const bad = await page.evaluate(() => col.byChar.has("뷁"));
  report(after === before + 1 && !bad, `빈 칸 글자 '가'가 후보로 더해짐 (${before}→${after}), 양식에 없는 '뷁'은 넣지 않음`);
}
console.log(requests.length ? `FAIL 외부 요청 발생: ${requests}` : "OK   외부로 나간 요청 없음");
await browser.close();
process.exit(failed || requests.length ? 1 : 0);
