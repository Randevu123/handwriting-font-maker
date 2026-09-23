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

// 장 번호를 여러 글꼴로 인쇄한 것처럼 바꿔, 글꼴이 달라도 번호를 읽는지 시험한다
const NUM_FONTS = ["", "DejaVu Sans", "Liberation Sans", "FreeSans", "IPAGothic", "Liberation Serif", "DejaVu Serif", "FreeSerif", "Liberation Mono"];
async function filledSheet(pageNo, numFont = "") {
  return page.evaluate(({ pageNo, blank, numFont }) => {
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
    for (const t of svg.querySelectorAll("text")) if (/^\d+ \/ \d+$/.test(t.textContent)) t.style.fontFamily = numFont ? `'${numFont}'` : "";
    document.querySelector(".guide").style.display = "none";
  }, { pageNo, blank: BLANK[pageNo] || [], numFont });
}

async function shoot(pageNo, file, numFont) {
  await filledSheet(pageNo, numFont);
  await page.locator(".page").nth(pageNo - 1).screenshot({ path: file });
}

const sheet1 = path.join(out, "sheet1.png"), sheet9 = path.join(out, "sheet9.png");
await shoot(1, sheet1);
await shoot(9, sheet9);
const sheets = [];
for (let n = 1; n <= 9; n++) { const f = path.join(out, `sheet-all${n}.png`); await shoot(n, f, NUM_FONTS[n - 1]); sheets.push(f); }

// 사진처럼 만들기: 바닥 위에 종이를 놓고 기울이고, 한쪽을 어둡게
const photo = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
// 잡티: 사진 센서 잡음처럼 보이는 무늬
const NOISE = `<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='1.8' numOctaves='2'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0.9 0'/></filter><rect width='300' height='300' filter='url(%23n)'/></svg>`;
async function makePhoto(sheet, file, t) {
  const b64 = fs.readFileSync(sheet).toString("base64");
  const scale = t.scale || 1;
  await photo.setViewportSize({ width: 1200 * scale, height: 1600 * scale });
  await photo.setContent(`<body style="margin:0;height:${1600 * scale}px;overflow:hidden;background:${t.bg};perspective:${1800 * scale}px">
    <img src="data:image/png;base64,${b64}" style="position:absolute;left:50%;top:50%;width:${t.w * scale}px;
      transform:translate(-50%,-50%) ${t.tf};box-shadow:0 8px 30px rgba(0,0,0,.35);filter:${t.filter || "none"}">
    <div style="position:absolute;inset:0;background:${t.shade}"></div>
    ${t.noise ? `<div style="position:absolute;inset:0;opacity:${t.noise};mix-blend-mode:overlay;background:url(&quot;data:image/svg+xml,${NOISE}&quot;)"></div>` : ""}</body>`);
  await photo.waitForTimeout(150);
  await photo.screenshot({ path: file, type: "jpeg", quality: t.q || 82 });
}
const cases = {
  "p1-straight": [sheet1, { bg: "#6d5d4c", w: 1000, tf: "", shade: "none" }],
  "p1-tilted": [sheet1, { bg: "#5b4b3c", w: 950, tf: "rotateX(14deg) rotateY(-8deg) rotate(-9deg)",
    shade: "linear-gradient(120deg, rgba(0,0,0,0) 30%, rgba(0,0,0,.28))" }],
  "p1-upside": [sheet1, { bg: "#404a52", w: 950, tf: "rotate(176deg)", shade: "none" }],
  "p1-lightbg": [sheet1, { bg: "#e9e6df", w: 900, tf: "rotate(4deg)", shade: "radial-gradient(circle at 20% 10%, rgba(255,255,255,.2), rgba(0,0,0,.18))" }],
  "p9-tilted": [sheet9, { bg: "#6d5d4c", w: 980, tf: "rotateX(-10deg) rotate(6deg)", shade: "none" }],
  // 더 어려운 조건
  "hard-blur": [sheet1, { bg: "#5b4b3c", w: 950, tf: "rotate(-5deg)", shade: "none", filter: "blur(1.6px)" }],
  "hard-dark": [sheet1, { bg: "#3a3029", w: 950, tf: "rotateX(10deg) rotate(3deg)", shade: "rgba(0,0,0,.45)", noise: 0.5, q: 60 }],
  "hard-steep": [sheet1, { bg: "#6d5d4c", w: 1000, tf: "rotateX(32deg) rotateY(12deg) rotate(-4deg)", shade: "none" }],
  "hard-warm": [sheet1, { bg: "#7a6040", w: 950, tf: "rotate(8deg)", shade: "linear-gradient(90deg, rgba(0,0,0,.35), rgba(0,0,0,0) 60%)", filter: "sepia(.6) saturate(1.4)" }],
  "hard-sideways": [sheet1, { bg: "#555", w: 780, tf: "rotate(88deg)", shade: "none" }],
  "hard-bigphoto": [sheet1, { bg: "#6d5d4c", w: 950, tf: "rotate(-3deg)", shade: "none", scale: 2.5, noise: 0.3, q: 70 }],
  // 모서리 하나가 사진 밖으로 잘린 경우: 잘못 자르지 말고 "찾지 못함"이라고 해야 한다
  "bad-cropped": [sheet1, { bg: "#555", w: 1050, tf: "rotate(88deg)", shade: "none" }],
  "hard-lowjpeg": [sheet1, { bg: "#6d5d4c", w: 900, tf: "rotate(2deg)", shade: "none", q: 25 }],
};
// 1~9장 전부: 장마다 기울기와 조명을 조금씩 다르게
for (let n = 1; n <= 9; n++) {
  const r = (k) => Math.sin(n * 12.9898 + k) * 0.5;
  cases[`all-p${n}`] = [sheets[n - 1], { bg: ["#6d5d4c", "#5b4b3c", "#404a52"][n % 3], w: 900 + r(1) * 80,
    tf: `rotateX(${r(2) * 16}deg) rotateY(${r(3) * 10}deg) rotate(${r(4) * 20 + (n === 5 ? 180 : 0)}deg)`,
    shade: n % 2 ? "linear-gradient(120deg, rgba(0,0,0,0) 40%, rgba(0,0,0,.25))" : "none" }];
}
for (const [name, [sheet, t]] of Object.entries(cases)) await makePhoto(sheet, path.join(out, name + ".jpg"), t);
fs.copyFileSync(path.join(out, "p1-tilted.jpg"), path.join(root, "cutter", "sample.jpg"));
await browser.close();
console.log("photos:", Object.keys(cases).join(", "));
