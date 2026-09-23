// 화면(index.html)이 쓸 수 있는 프로그램 기능만 골라서 열어 준다.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  // 프로그램에 들어 있는 AI 모델 파일(바이트)
  readModel: () => ipcRenderer.invoke("read-model"),
  // 양식·다시 쓸 종이 인쇄 (인쇄 창이 뜬다)
  printHtml: (html) => ipcRenderer.invoke("print-html", html),
  // 양식을 PDF로 저장 (저장 위치를 묻는다)
  savePdf: (html, name) => ipcRenderer.invoke("save-pdf", html, name),
});
