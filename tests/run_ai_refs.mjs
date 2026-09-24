// AI 본보기 확인: 글꼴에는 고른 후보, AI는 여러 번 쓴 후보까지 모두 (고르지 않은 후보 중 점이 묻은 것은 뺀다)
// 실행: node tests/run_ai_refs.mjs
import { createRequire } from "module";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");
const r = await page.evaluate(async () => {
  const png = (w, speck) => { const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(40, 30, w, 100); x.fillRect(80, 60, 50, 12); if (speck) x.fillRect(145, 145, 4, 4); return c.toDataURL(); };
  // 가: 후보 2개(둘 다 깨끗), 나: 후보 2개(둘째에 점), 다: 후보 1개
  await addGlyphs([{ char: "가", png: png(12), page: 1 }, { char: "나", png: png(12), page: 1 }, { char: "다", png: png(12), page: 1 }]);
  await addGlyphs([{ char: "가", png: png(14), page: 1 }, { char: "나", png: png(14, true), page: 1 }]);
  await loadCollection(); renderAll();
  const refs = await aiTrainRefs();
  const n = (c) => refs.filter((x) => x.char === c).length;
  const inp = aiInputs();
  return { ga: n("가"), na: n("나"), da: n("다"), pickedNa: refs.find((x) => x.char === "나").png === pickedGlyph("나").png,
    plan: inp.refs.length, cands: inp.cands, text: (await (renderAIPanel(), new Promise((res) => setTimeout(res, 300))), document.getElementById("ai-plan").textContent) };
});
check(r.ga === 2 && r.da === 1, `AI는 여러 번 쓴 후보를 모두 본보기로 씀 (가 ${r.ga}개, 다 ${r.da}개)`);
check(r.na === 1 && r.pickedNa, `고르지 않은 후보 중 점이 묻은 것은 AI 본보기에서 뺌 (나 ${r.na}개, 고른 후보는 넣음)`);
check(r.plan === 3 && r.cands === 5 && /후보까지 5개/.test(r.text), `안내: ${r.text.slice(0, 50)}…`);
check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
