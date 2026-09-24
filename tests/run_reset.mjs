// 초기화 확인: 두 번 눌러야 지워지고, 글자·고른 후보·AI 글자·검수 기록이 모두 사라지며, 다시 열어도 빈 상태.
// 실행: node tests/run_reset.mjs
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
const url = "file://" + path.join(root, "cutter", "index.html");
await page.goto(url);
await page.waitForFunction(() => document.body.dataset.ready === "1");

await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(40, 30, 12, 100);
  await addGlyphs(["가", "나", "다"].map((char) => ({ char, png: c.toDataURL(), page: 1 })));
  await tx("glyphs", "readwrite", (g) => g.add({ char: "뷁", png: c.toDataURL(), page: 0, addedAt: 1, ai: true }));
  localStorage.setItem("aiReviewDone", "1"); localStorage.setItem("fontSaved", "1"); localStorage.setItem("homeText", "내 문장");
  await loadCollection(); renderAll();
});
await page.click("#tab-backup");
check(await page.isVisible("#reset-all"), "백업 화면에 '초기화하기' 단추가 있음");
await page.click("#reset-all");
check(/한 번 더/.test(await page.textContent("#reset-all")) && /백업하지 않은 글자/.test(await page.textContent("#reset-state")), "한 번 누르면 확인을 묻고, 백업 안 한 글자가 있다고 알려 줌");
check(await page.evaluate(() => col.byChar.size) === 3, "한 번만 눌러서는 아무것도 지워지지 않음");
await page.click("#reset-cancel");
check(await page.textContent("#reset-all") === "초기화하기" && await page.$eval("#reset-cancel", (e) => e.hidden), "취소하면 처음 단추로 돌아옴");
await page.click("#reset-all");
await page.click("#reset-all");
await page.waitForFunction(() => /초기화했습니다/.test(document.getElementById("backup-msg").textContent));
const st = await page.evaluate(async () => ({ hand: col.byChar.size, ai: col.ai.size, rows: (await tx("glyphs", "readonly", (g) => all(g))).length,
  review: localStorage.getItem("aiReviewDone"), saved: localStorage.getItem("fontSaved"), text: localStorage.getItem("homeText") }));
check(st.hand === 0 && st.ai === 0 && st.rows === 0, "두 번 누르면 모은 글자와 AI 글자가 모두 지워짐");
check(st.review === null && st.saved === null && st.text === "내 문장", "검수·글꼴 저장 기록은 지우고, 처음 화면 문장은 그대로");
await page.click("#tab-home");
check(/양식/.test(await page.textContent("#next-title")), `처음 화면이 첫 단계부터 다시 안내함 (${await page.textContent("#next-title")})`);
await page.reload();
await page.waitForFunction(() => document.body.dataset.ready === "1");
check(await page.evaluate(() => col.byChar.size + col.ai.size) === 0, "다시 열어도 빈 상태");

check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
