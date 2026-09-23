// 테스트용 "찍은 사진"을 만든다: 양식에 가짜 손글씨를 채우고, 비뚤게 찍은 것처럼 만든다.
// 실행: node tests/make_photos.mjs   (결과: tests/photos/*.jpg, cutter/sample.jpg)
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const out = path.join(root, "tests", "photos");
fs.mkdirSync(out, { recursive: true });

// 일부러 비워 둘 칸 번호(0부터). 자르기 결과에서 정확히 이 칸들만 빈칸이어야 한다.
export const BLANK = { 1: [4, 17, 33], 9: [2] };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 900, height: 1200 } });
await page.goto("file://" + path.join(root, "form", "form.html"));

async function filledSheet(pageNo) {
  return page.evaluate(({ pageNo, blank }) => {
    document.querySelectorAll(".fake").forEach((e) => e.remove());
    const svg = document.querySelectorAll(".sheet")[pageNo - 1];
    let seed = pageNo * 97;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    [...svg.querySelectorAll("text.trace")].forEach((t, i) => {
      if (blank.includes(i)) return;
      const f = t.cloneNode(true);
      f.setAttribute("class", "fake");
      f.setAttribute("fill", "#1b1b22");
      f.setAttribute("font-size", String(15 + rnd() * 4));
      f.style.fontFamily = "'WenQuanYi Zen Hei Sharp', serif";
      const x = +t.getAttribute("x") + (rnd() - 0.5) * 3, y = +t.getAttribute("y") + (rnd() - 0.5) * 3 - 1;
      f.setAttribute("x", x); f.setAttribute("y", y);
      f.setAttribute("transform", `rotate(${(rnd() - 0.5) * 8} ${x} ${y})`);
      svg.append(f);
    });
    document.querySelector(".guide").style.display = "none";
  }, { pageNo, blank: BLANK[pageNo] || [] });
}

async function shoot(pageNo, file) {
  await filledSheet(pageNo);
  await page.locator(".page").nth(pageNo - 1).screenshot({ path: file });
}

const sheet1 = path.join(out, "sheet1.png"), sheet9 = path.join(out, "sheet9.png");
await shoot(1, sheet1);
await shoot(9, sheet9);

// 사진처럼 만들기: 바닥 위에 종이를 놓고 기울이고, 한쪽을 어둡게
const photo = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
async function makePhoto(sheet, file, t) {
  const b64 = fs.readFileSync(sheet).toString("base64");
  await photo.setContent(`<body style="margin:0;height:1600px;overflow:hidden;background:${t.bg};perspective:1800px">
    <img src="data:image/png;base64,${b64}" style="position:absolute;left:50%;top:50%;width:${t.w}px;
      transform:translate(-50%,-50%) ${t.tf};box-shadow:0 8px 30px rgba(0,0,0,.35)">
    <div style="position:absolute;inset:0;background:${t.shade}"></div></body>`);
  await photo.waitForTimeout(100);
  await photo.screenshot({ path: file, type: "jpeg", quality: 82 });
}
const cases = {
  "p1-straight": [sheet1, { bg: "#6d5d4c", w: 1000, tf: "", shade: "none" }],
  "p1-tilted": [sheet1, { bg: "#5b4b3c", w: 950, tf: "rotateX(14deg) rotateY(-8deg) rotate(-9deg)",
    shade: "linear-gradient(120deg, rgba(0,0,0,0) 30%, rgba(0,0,0,.28))" }],
  "p1-upside": [sheet1, { bg: "#404a52", w: 950, tf: "rotate(176deg)", shade: "none" }],
  "p1-lightbg": [sheet1, { bg: "#e9e6df", w: 900, tf: "rotate(4deg)", shade: "radial-gradient(circle at 20% 10%, rgba(255,255,255,.2), rgba(0,0,0,.18))" }],
  "p9-tilted": [sheet9, { bg: "#6d5d4c", w: 980, tf: "rotateX(-10deg) rotate(6deg)", shade: "none" }],
};
for (const [name, [sheet, t]] of Object.entries(cases)) await makePhoto(sheet, path.join(out, name + ".jpg"), t);
fs.copyFileSync(path.join(out, "p1-tilted.jpg"), path.join(root, "cutter", "sample.jpg"));
await browser.close();
console.log("photos:", Object.keys(cases).join(", "));
