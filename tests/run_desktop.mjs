// 데스크톱 프로그램(Electron) 확인: 창, 들어 있는 AI 모델, PDF 저장, 파일 저장, 인터넷 차단.
// 실행: (cd desktop && npm install && node prepare.mjs) 뒤에
//       xvfb-run -a node tests/run_desktop.mjs   (화면이 없는 컴퓨터에서는 xvfb-run)
//   BACKUP=백업.json 을 주면 프로그램 안에서 AI 글자 몇 자도 만들어 본다
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
const require = createRequire(import.meta.url);
const { _electron } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const desk = path.join(root, "desktop");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), "jachwi-save-"));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "jachwi-data-"));
// PACKAGED=만든 프로그램 실행 파일 을 주면 설치 파일로 만든 프로그램을 확인한다
const PACKAGED = process.env.PACKAGED || "";
const exe = PACKAGED || path.join(desk, "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron");
const appArgs = PACKAGED ? [] : [desk];
const app = await _electron.launch({
  executablePath: exe,
  args: [...appArgs, "--no-sandbox", `--user-data-dir=${userData}`],
  env: { ...process.env, JACHWI_TEST_SAVE_DIR: saveDir },
});
const win = await app.firstWindow();
const errors = [];
win.on("pageerror", (e) => errors.push(e.message));
await win.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 60000 });

const title = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle());
check(title === "자취 · 손글씨 글꼴 만들기", `프로그램 창 제목: ${title}`);
check(await win.evaluate(() => !!(window.desktop && window.desktop.isDesktop)), "화면에서 프로그램 기능(인쇄, PDF, 모델)을 쓸 수 있음");
check(await win.evaluate(() => typeof require === "undefined" && typeof process === "undefined"), "화면에서 컴퓨터 파일에 마음대로 손댈 수 없음 (Node 기능 막힘)");

// 들어 있는 AI 모델이 저절로 준비된다
await win.click("#tab-ai");
await win.waitForFunction(() => /프로그램에 들어 있습니다/.test(document.getElementById("ai-model-state").textContent), null, { timeout: 60000 });
check(await win.$eval("#ai-model-box", (e) => e.hidden), "AI 모델이 저절로 준비되고, 모델 파일 고르기는 숨겨짐");

// 인터넷으로 나가는 요청은 막힌다
const net = await win.evaluate(() => new Promise((r) => { const i = new Image(); i.onload = () => r("loaded"); i.onerror = () => r("blocked"); i.src = "https://www.google.com/favicon.ico?" + Date.now(); setTimeout(() => r("timeout"), 8000); }));
check(net === "blocked", `인터넷 요청 차단 (${net})`);

// 양식을 PDF로 저장
await win.click("#tab-form");
check(await win.textContent("#blank-download") === "PDF로 저장" && /양식 인쇄하기/.test(await win.textContent("#form-print")), "양식 화면: '양식 인쇄하기'와 'PDF로 저장' 단추");
await win.click("#blank-download");
await win.waitForFunction(() => /PDF를 저장했습니다/.test(document.getElementById("blank-msg").textContent), null, { timeout: 60000 });
const pdfName = fs.readdirSync(saveDir).find((f) => f.endsWith(".pdf"));
const pdf = pdfName ? fs.readFileSync(path.join(saveDir, pdfName)) : Buffer.alloc(0);
const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
check(pdf.slice(0, 5).toString() === "%PDF-" && pages === 4, `양식 PDF 저장: ${pdfName} (${Math.round(pdf.length / 1024)}KB, ${pages}쪽)`);

// 백업 파일 저장 (내려받기 → 저장)
await win.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#16181a"; x.fillRect(60, 40, 30, 80);
  await addGlyphs([{ char: "가", png: c.toDataURL(), page: 1 }]); renderAll();
});
await win.click("#tab-backup");
await win.click("#backup-save");
const t0 = Date.now();
while (!fs.readdirSync(saveDir).some((f) => /^handwriting-backup-.*\.json$/.test(f)) && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 300));
const bk = fs.readdirSync(saveDir).find((f) => /^handwriting-backup-.*\.json$/.test(f));
check(!!bk && JSON.parse(fs.readFileSync(path.join(saveDir, bk), "utf-8")).glyphs.length === 1, `백업 파일 저장: ${bk}`);

// 프로그램 안에서 AI 글자 만들기 (백업이 있을 때)
if (process.env.BACKUP) {
  await win.click("#tab-backup");
  await win.setInputFiles("#backup-file", process.env.BACKUP);
  await win.waitForFunction(() => /불러왔습니다/.test(document.getElementById("backup-msg").textContent), null, { timeout: 120000 });
  await win.click("#tab-ai");
  await win.evaluate(() => { window.AI_ONLY = "뷁쀍"; window.AI_WORKERS = 2; });
  await win.click("#ai-run");
  await win.waitForFunction(() => /done|error/.test(document.body.dataset.aiState || ""), null, { timeout: 600000, polling: 1000 });
  const msg = await win.textContent("#ai-msg");
  check(await win.evaluate(() => document.body.dataset.aiState) === "done" && await win.evaluate(() => col.ai.has("뷁") && col.ai.has("쀍")), `프로그램 안에서 AI 글자 만들기: ${msg}`);
}

// 창을 닫았다 다시 열어도 모은 글자가 남는다
await app.close();
const app2 = await _electron.launch({ executablePath: exe, args: [...appArgs, "--no-sandbox", `--user-data-dir=${userData}`], env: { ...process.env, JACHWI_TEST_SAVE_DIR: saveDir } });
const win2 = await app2.firstWindow();
await win2.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 60000 });
check(await win2.evaluate(() => col.byChar.has("가")), "프로그램을 껐다 켜도 모은 글자가 남아 있음");
await app2.close();

check(!errors.length, `화면 오류 없음${errors.length ? ": " + errors.join(" / ") : ""}`);
console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
