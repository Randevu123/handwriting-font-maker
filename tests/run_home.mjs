// 처음 화면 확인: '다음에 할 일'이 진행에 따라 바뀌는지, 왼쪽 단계 표시, 사진 끌어다 놓기.
// 실행: node tests/make_photos.mjs && node tests/run_home.mjs
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("file://" + path.join(root, "cutter", "index.html"));
await page.waitForFunction(() => document.body.dataset.ready === "1");

const state = () => page.evaluate(() => ({
  title: document.getElementById("next-title").textContent,
  next: [...document.querySelectorAll(".nav-btn[data-state=next]")].map((b) => b.dataset.tab).join(),
  done: [...document.querySelectorAll(".nav-btn[data-state=done]")].map((b) => b.dataset.tab).join(),
  visible: document.querySelector('[data-panel="home"]').hidden === false,
}));

let s = await state();
check(s.visible, "처음에는 처음 화면이 열림");
check(/양식을 인쇄/.test(s.title) && s.next === "form", `빈 상태: 다음에 할 일은 양식 인쇄 (${s.title})`);
check(!!(await page.$eval("#brand-logo", (i) => i.naturalWidth)), "왼쪽 위에 로고가 보임");
// 첫 화면: 무엇인지, 원리, 사용 방법, 자주 묻는 질문
const guide = await page.evaluate(() => ({
  lede: document.querySelector('[data-panel="home"] .hero .lede').textContent,
  how: [...document.querySelectorAll(".how-card h3")].map((h) => h.textContent.replace(/^\d/, "")),
  steps: [...document.querySelectorAll("#journey .j-step p")].filter((p) => p.textContent.length > 20).length,
  faq: document.querySelectorAll(".faq details").length,
}));
check(/글꼴 파일\(TTF\)/.test(guide.lede) && /AI/.test(guide.lede), "첫 화면 맨 위에 무엇을 하는 프로그램인지 설명");
check(guide.how.length === 4 && /조각/.test(guide.how.join()), `원리 4가지: ${guide.how.join(" / ")}`);
check(guide.steps === 6, "사용 방법 여섯 단계에 단계마다 쉬운 설명");
check(guide.faq >= 5, `자주 묻는 질문 ${guide.faq}개`);
check(/그저 평범한 내 필적/.test(await page.textContent("#home-spec")), "첫 화면 문장은 자취의 기본 문장");
check(await page.$eval("#form-thumb", (e) => !e.firstChild) === true, "양식 미리보기는 양식 화면을 열 때 그림");

// 다른 화면에 있다가 다시 켜도 첫 화면(소개)부터 열린다
await page.click("#tab-backup");
await page.reload();
await page.waitForFunction(() => document.body.dataset.ready === "1");
check(await page.$eval('[data-panel="home"]', (e) => !e.hidden), "다시 켜면 늘 첫 화면부터");

// 다음에 할 일 단추 → 양식 화면
await page.click("#next-go");
check(await page.$eval('[data-panel="form"]', (e) => !e.hidden) && await page.$eval("#form-thumb svg", (e) => !!e), "'양식 인쇄하러 가기' → 양식 화면, 양식 미리보기가 보임");

// 필수 글자를 몇 자만 모으면: 사진 넣기 차례
await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(60, 40, 30, 80);
  const png = c.toDataURL();
  await addGlyphs(REQUIRED.slice(0, 10).map((char) => ({ char, png, page: 1 })));
  renderAll(); showTab("home");
});
s = await state();
check(/1장 사진을 넣어/.test(s.title) && s.next === "add" && s.done === "form", `몇 자 모은 뒤: 1장 사진 넣기 차례, 양식 인쇄는 끝남 (${s.title})`);
check(/380자 남았어요/.test(await page.textContent("#next-desc")), "남은 필수 글자 수 안내");

// 필수 글자를 다 모으고, 한 글자는 후보가 둘: 고르기 차례
await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(50, 40, 40, 80);
  const png = c.toDataURL();
  await addGlyphs(REQUIRED.slice(10).map((char) => ({ char, png, page: 2 })));
  await addGlyphs([{ char: "가", png, page: 1 }]);
  renderAll();
});
s = await state();
check(/고를 글자 1자/.test(s.title) && s.next === "status" && /form/.test(s.done) && /add/.test(s.done), `다 모은 뒤 후보가 둘인 글자: 고르기 차례 (${s.title})`);
check(await page.textContent("#home-pct") === "100%", "진행 원: 100%");
await page.click("#next-go");
check(await page.$eval("#detail", (e) => !e.hidden) && /"가"/.test(await page.textContent("#detail-title")), "'차례로 고르기' → 글자 다듬기 화면에서 '가' 후보 창이 열림");
check(await page.evaluate(() => document.getElementById("app").classList.contains("drawer-open")), "후보 창이 열리면 글자 목록이 가려지지 않게 비켜 줌");
await page.keyboard.press("Escape");
check(await page.$eval("#detail", (e) => e.hidden), "Esc로 후보 창 닫기");
await page.evaluate(async () => { const g = col.byChar.get("가"); await choose("가", g[0].id); renderAll(); showTab("home"); });
s = await state();
check(/AI로 채워요/.test(s.title) && s.next === "ai", `고른 뒤: AI 차례 (${s.title})`);

// 사진을 창에 끌어다 놓으면 사진 넣기 화면에서 처리
const b64 = fs.readFileSync(path.join(root, "tests", "photos", "p2-tilted.jpg")).toString("base64");
await page.evaluate(async (b64) => {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bin], "p2.jpg", { type: "image/jpeg" }));
  document.body.dataset.done = "";
  window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true }));
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
}, b64);
await page.waitForFunction(() => document.body.dataset.done, null, { timeout: 60000 });
check(await page.$eval('[data-panel="add"]', (e) => !e.hidden) && await page.$eval("article.photo", (c) => c.dataset.auto) === "2", "사진을 끌어다 놓으면 사진 넣기 화면으로 가서 2장으로 읽음");
check(!(await page.evaluate(() => document.body.classList.contains("dragging"))), "놓은 뒤 끌기 표시가 사라짐");

check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
await browser.close();
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
