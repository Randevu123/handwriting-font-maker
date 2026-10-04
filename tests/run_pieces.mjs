// 5단계 ① AI가 배운 글자 조각: 조각 그리기, 본보기 빼기·다시 넣기, 바뀐 조각으로 AI 글자 다시 만들기 (모델 파일 필요).
// 실행: BACKUP=백업.json MODEL=ai/web/handwriting-ai-model.bin node tests/run_pieces.mjs
import { createRequire } from "module";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1200, height: 1100 } });
const external = [], errors = [];
page.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");
await page.click("#tab-backup");
await page.setInputFiles("#backup-file", process.env.BACKUP);
await page.waitForFunction(() => /불러왔습니다/.test(document.getElementById("backup-msg").textContent), null, { timeout: 120000 });
await page.click("#tab-ai");
await page.setInputFiles("#ai-model-file", process.env.MODEL);
await page.waitForFunction(() => /모델 파일을 넣었습니다/.test(document.getElementById("ai-msg").textContent));
// 받침 ㄲ이 들어간 AI 글자 몇 개 (다시 만들기 대상)
await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = c.height = 128; c.getContext("2d").fillRect(40, 40, 30, 30);
  await tx("glyphs", "readwrite", (g) => { for (const char of ["닦", "솎", "꺾"]) if (!col.byChar.has(char)) g.add({ char, png: c.toDataURL(), page: 0, addedAt: 1, ai: true }); });
  await loadCollection(); renderAll();
});

await page.click("#tab-review");
await page.click("#pc-open");
await page.waitForFunction(() => document.body.dataset.pcReady === "1" || /못했습니다/.test($("pc-msg").textContent), null, { timeout: 900000, polling: 1000 });
const n = await page.$$eval(".pc-tile:not(:disabled)", (b) => b.length);
check(n > 50, `조각을 그림: 익힌 조각 ${n}개 (${await page.textContent("#pc-msg")})`);
const painted = await page.evaluate(async () => {
  const im = document.querySelector(`.pc-tile[data-addr="${AI_BASE[2] + 2}"] img`), al = await glyphAlpha(im.src), d = im.src;
  const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); const img = new Image(); img.src = d; await img.decode(); x.drawImage(img, 0, 0);
  const px = x.getImageData(0, 0, 128, 128).data; let or = 0, ink = 0, lowOr = 0;
  for (let i = 0; i < 128 * 128; i++) if (px[i * 4 + 3] > 128) { ink++; if (px[i * 4] > 150) { or++; if (i / 128 > 70) lowOr++; } }
  return { ink, or, lowOr };
});
check(painted.or > 30 && painted.or < painted.ink * 0.7 && painted.lowOr > painted.or * 0.6, `받침 ㄲ: 주황은 글자 일부(${painted.or}/${painted.ink}칸)이고 대부분 아래쪽(받침 자리)`);

const a = await page.evaluate(() => AI_BASE[2] + 2);
await page.click(`.pc-tile[data-addr="${a}"]`);
await page.waitForFunction((a) => document.body.dataset.pcShown === String(a), a, { timeout: 120000 });
const src = await page.$$eval("#pc-d-src .pc-card", (c) => c.length);
check(src >= 2, `ㄲ 받침을 익힌 내 글씨 ${src}개`);
const before = await page.$eval("#pc-d-ex img", (i) => i.src);
const outI = await page.evaluate((a) => pc.s.sources(a)[0], a), outChar = await page.evaluate((i) => pc.s.items[i].char, outI);
const skipOf = () => page.evaluate((i) => (pcGlyph(pc.s.items[i]) || {}).aiSkip, outI);
await page.click("#pc-d-src .pc-card:first-child button:first-child");
await page.waitForFunction(() => /뺐습니다/.test($("pc-d-msg").textContent), null, { timeout: 120000 });
const after = await page.$eval("#pc-d-ex img", (i) => i.src);
check(after !== before, "본보기를 빼면 보기 글자가 바로 다시 그려짐");
const st = { skip: await skipOf(), changed: await page.evaluate((a) => pc.changed.has(a), a) };
check(JSON.stringify(st.skip) === "[2]" && st.changed, `'${outChar}'의 받침 자리만 뺀 것이 글자 기록에 남음 (aiSkip ${JSON.stringify(st.skip)})`);
check(await page.isVisible("#pc-remake") && await page.$eval(`.pc-tile[data-addr="${a}"]`, (b) => b.dataset.changed === "1"), "바뀐 조각 표시와 '다시 만들기' 단추");
if (src === 2) check(await page.$eval("#pc-d-src .pc-card:last-child button:first-child", (b) => b.disabled), "본보기가 하나만 남으면 더 뺄 수 없음");
// 다시 넣으면 처음 그림과 같아진다
await page.click("#pc-d-src .pc-card:first-child button:first-child");
await page.waitForFunction(() => /다시 넣었습니다/.test($("pc-d-msg").textContent), null, { timeout: 120000 });
const back = await page.$eval("#pc-d-ex img", (i) => i.src);
const same = await page.evaluate(async ([p, q]) => { const A = await glyphAlpha(p), B = await glyphAlpha(q); let d = 0; for (let i = 0; i < A.a.length; i++) d += Math.abs(A.a[i] - B.a[i]); return d / A.a.length; }, [before, back]);
check(same < 0.01, `다시 넣으면 처음과 같은 그림 (차이 ${same.toFixed(4)})`);
check(!(await skipOf()), "다시 넣으면 기록도 지워짐");
// 다시 빼고, 바뀐 조각으로 AI 글자 다시 만들기
await page.click("#pc-d-src .pc-card:first-child button:first-child");
await page.waitForFunction(() => /뺐습니다/.test($("pc-d-msg").textContent), null, { timeout: 120000 });
const old = await page.evaluate(() => col.ai.get("닦").png);
await page.click("#pc-remake");
await page.waitForFunction(() => document.body.dataset.pcRemade !== undefined, null, { timeout: 300000 });
check(await page.evaluate((o) => col.ai.get("닦").png !== o && !col.ai.get("닦").reviewed, old), `다시 만들기: ㄲ 받침이 든 AI 글자가 새로 그려짐 (${await page.textContent("#pc-msg")})`);
check(await page.$eval("#pc-remake", (b) => b.hidden), "다시 만든 뒤 단추가 사라짐");
// 다른 단계로 가면 닫힌다
await page.click("#tab-preview");
check(await page.evaluate(() => pc.s === null), "다른 단계로 가면 조각 보기를 닫아 메모리를 비움");
check(!external.length, `밖으로 나간 요청 없음${external.length ? ": " + external.join(", ") : ""}`);
check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
