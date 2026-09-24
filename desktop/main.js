// 자취 데스크톱 프로그램: 글자 모음 화면(index.html)을 프로그램 창으로 띄운다.
// - 인터넷으로 나가는 요청은 모두 막는다 (사진과 글씨는 이 컴퓨터 안에서만)
// - AI 모델 파일이 프로그램 안에 들어 있어서 따로 고르지 않아도 된다
// - 양식 인쇄와 PDF 저장
const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");

const APP_DIR = path.join(__dirname, "app");
// asarUnpack으로 풀어 둔 모델 파일 (개발 중에는 app 폴더 그대로)
const MODEL = path.join(__dirname.replace(/app\.asar$/, "app.asar.unpacked"), "app", "handwriting-ai-model.bin");
const TITLE = "자취 · 손글씨 글꼴 만들기";
// 자동 테스트용: 저장 창 대신 이 폴더에 저장한다
const TEST_SAVE_DIR = process.env.JACHWI_TEST_SAVE_DIR || "";

app.setName("자취");
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 880, minWidth: 980, minHeight: 660,
    title: TITLE, backgroundColor: "#f6f4ee", show: false,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    },
  });
  win.once("ready-to-show", () => win.show());
  win.on("page-title-updated", (e) => e.preventDefault());
  win.loadFile(path.join(APP_DIR, "index.html"));
  // 새 창·다른 주소로 가는 것을 막는다
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("file://")) e.preventDefault(); });
}

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  // 인터넷으로 나가는 요청은 모두 막는다 (파일·그림 데이터만 허용)
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|data|blob|devtools):/.test(d.url) }));
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  // 글꼴·백업 파일 저장: 어디에 저장할지 묻는다
  session.defaultSession.on("will-download", (e, item) => {
    if (TEST_SAVE_DIR) { item.setSavePath(path.join(TEST_SAVE_DIR, item.getFilename())); return; }
    item.setSaveDialogOptions({ title: "저장할 곳 고르기", defaultPath: path.join(app.getPath("downloads"), item.getFilename()) });
  });
  Menu.setApplicationMenu(buildMenu());
  createWindow();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

// ---------- 화면에서 부르는 기능 ----------
ipcMain.handle("read-model", async () => {
  try { return await fs.promises.readFile(MODEL); } catch { return null; }
});

// 인쇄용 HTML을 보이지 않는 창에 띄운다
async function loadHidden(html) {
  const file = path.join(os.tmpdir(), `jachwi-print-${Date.now()}.html`);
  await fs.promises.writeFile(file, html, "utf-8");
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await w.loadFile(file);
  return { w, done: () => { w.destroy(); fs.promises.unlink(file).catch(() => {}); } };
}
ipcMain.handle("print-html", async (e, html) => {
  const { w, done } = await loadHidden(html);
  return new Promise((resolve) => {
    w.webContents.print({ silent: false, printBackground: true, pageSize: "A4", margins: { marginType: "none" } }, (ok, reason) => {
      done();
      resolve({ ok, canceled: !ok && /cancel/i.test(String(reason)) });
    });
  });
});
ipcMain.handle("save-pdf", async (e, html, name) => {
  let target = TEST_SAVE_DIR ? path.join(TEST_SAVE_DIR, name) : null;
  if (!target) {
    const r = await dialog.showSaveDialog(win, { title: "PDF로 저장", defaultPath: path.join(app.getPath("documents"), name), filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (r.canceled || !r.filePath) return { canceled: true };
    target = r.filePath;
  }
  const { w, done } = await loadHidden(html);
  try {
    const pdf = await w.webContents.printToPDF({ pageSize: "A4", printBackground: true, margins: { marginType: "none" } });
    await fs.promises.writeFile(target, pdf);
    return { ok: true, path: target };
  } catch (err) {
    return { ok: false, error: String(err) };
  } finally { done(); }
});

// ---------- 메뉴 ----------
function about() {
  dialog.showMessageBox(win, {
    type: "info", title: "자취 정보", message: `자취 ${app.getVersion()}`,
    detail: [
      "손글씨로 나만의 글꼴을 만드는 프로그램입니다.",
      "© 2026 자취 · Made by. 문혁재",
      "사진과 글씨는 이 컴퓨터 안에서만 처리하고, 인터넷으로 보내지 않습니다.",
      "",
      "함께 쓰는 것",
      "· DM-Font 한글 손글씨 모델 (NAVER Corp., MIT 라이선스)",
      "· ONNX Runtime Web (Microsoft, MIT 라이선스)",
      "· 나눔손글씨 붓 영문 (NHN Corp., SIL Open Font License 1.1)",
      "· Electron (MIT 라이선스)",
    ].join("\n"),
  });
}
function buildMenu() {
  const mac = process.platform === "darwin";
  return Menu.buildFromTemplate([
    ...(mac ? [{ label: "자취", submenu: [{ label: "자취 정보", click: about }, { type: "separator" }, { role: "hide", label: "자취 가리기" }, { role: "quit", label: "자취 끝내기" }] }] : []),
    { label: "파일", submenu: [mac ? { role: "close", label: "창 닫기" } : { role: "quit", label: "끝내기" }] },
    { label: "편집", submenu: [
      { role: "undo", label: "실행 취소" }, { role: "redo", label: "다시 실행" }, { type: "separator" },
      { role: "cut", label: "잘라내기" }, { role: "copy", label: "복사" }, { role: "paste", label: "붙여넣기" }, { role: "selectAll", label: "모두 선택" },
    ] },
    { label: "보기", submenu: [
      { role: "zoomIn", label: "크게 보기" }, { role: "zoomOut", label: "작게 보기" }, { role: "resetZoom", label: "원래 크기" },
      { type: "separator" }, { role: "togglefullscreen", label: "전체 화면" }, { type: "separator" },
      { role: "reload", label: "새로 고침" }, { role: "toggleDevTools", label: "개발자 도구" },
    ] },
    { label: "도움말", submenu: [
      { label: "자취 정보", click: about },
      { label: "받은 글꼴 파일이 있는 폴더 열기", click: () => shell.openPath(app.getPath("downloads")) },
    ] },
  ]);
}
