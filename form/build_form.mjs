// 인쇄용 양식(form.html)과 PDF를 만든다: node form/build_form.mjs
// 그림은 sheet.js(글자 모음 화면의 "다시 쓸 종이"와 같은 코드)가 그린다.
import fs from "fs";
import path from "path";
import { createRequire } from "module";
const here = path.dirname(new URL(import.meta.url).pathname);
const L = JSON.parse(fs.readFileSync(path.join(here, "layout.json"), "utf-8"));
// 로고(logo/logo.js)를 먼저 읽어야 sheet.js가 머리글에 그린다
const code = fs.readFileSync(path.join(here, "logo", "logo.js"), "utf-8") + "\n" + fs.readFileSync(path.join(here, "sheet.js"), "utf-8");
const sheetDocument = new Function("L", "active", "title", code + "\nreturn sheetDocument(L, active, title);");
fs.writeFileSync(path.join(here, "form.html"), sheetDocument(L, null, "손글씨 모으기 양식"));
console.log("form.html 생성");
try {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
  const b = await chromium.launch({ executablePath: process.env.CHROME });
  const p = await b.newPage();
  await p.goto("file://" + path.join(here, "form.html"));
  await p.pdf({ path: path.join(here, "form.pdf"), format: "A4", printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  await b.close();
  console.log("form.pdf 생성");
} catch (e) { console.log("form.pdf는 만들지 못함 (playwright 필요):", e.message.split("\n")[0]); }
