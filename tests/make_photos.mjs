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
const L = JSON.parse(fs.readFileSync(path.join(root, "form", "layout.json"), "utf-8"));
const sheetJs = fs.readFileSync(path.join(root, "form", "logo", "logo.js"), "utf-8") + "\n" + fs.readFileSync(path.join(root, "form", "sheet.js"), "utf-8");
const sheetDocument = new Function("L", "active", "title", sheetJs + "\nreturn sheetDocument(L, active, title);");
const CHARS = [...L.chars];

// 일부러 비워 둘 칸 번호. 자르기 결과에서 정확히 이 칸들만 빈칸이어야 한다. (마지막은 숫자 '2')
export const BLANK = [4, 17, 33, CHARS.indexOf("2"), CHARS.indexOf("Z"), CHARS.indexOf("q"), CHARS.indexOf("“"), CHARS.indexOf("#")];
// 마지막 장 빈 칸(글자 칸 뒤)에 다시 써 볼 글자: 빈 칸 첫째·둘째 칸. 나머지 빈 칸은 비워 둔다
export const BLANK_WRITE = { [CHARS.length]: "가", [CHARS.length + 1]: "씨" };
// 다시 쓰기 종이에 담을 글자
export const REWRITE = ["가", "날", "씨", "좋", "0", "?"];

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ deviceScaleFactor: 3, viewport: { width: 900, height: 1200 } });

// 칸 가운데에 가짜 손글씨(다른 글꼴, 크기·위치·기울기 제각각)를 쓰고, 장마다 그림으로 저장한다
const PER = L.cols * L.rows;
async function fill(html, blank, seed0, prefix) {
  await page.setContent(html);
  const pages = await page.evaluate(({ blank, seed0, chars, per, extra }) => {
    document.querySelector(".guide").style.display = "none";
    let seed = seed0;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const nos = [];
    for (const svg of document.querySelectorAll(".sheet")) {
      const pageNo = +[...svg.querySelectorAll("text")].find((t) => /^\d+ \/ \d+$/.test(t.textContent)).textContent.split(" ")[0];
      nos.push(pageNo);
      for (const g of svg.querySelectorAll("g.cell")) {
        const i = (pageNo - 1) * per + +g.dataset.i;
        const text = chars[i] ?? extra[i];
        if (g.dataset.on !== "1" || blank.includes(i) || !text) continue;
        const r = g.querySelector("rect"), x = +r.getAttribute("x"), y = +r.getAttribute("y"), s = +r.getAttribute("width");
        const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
        const fx = x + s / 2 + (rnd() - 0.5) * 2, fy = y + s * 0.78 + (rnd() - 0.5) * 2;
        t.setAttribute("x", fx); t.setAttribute("y", fy); t.setAttribute("text-anchor", "middle");
        t.setAttribute("font-size", String(s * (0.56 + rnd() * 0.14))); t.setAttribute("fill", "#1b1b22");
        t.setAttribute("transform", `rotate(${(rnd() - 0.5) * 8} ${fx} ${fy})`);
        t.style.fontFamily = "'WenQuanYi Zen Hei Sharp', serif";
        t.textContent = text;
        svg.append(t);
      }
    }
    return nos;
  }, { blank, seed0, chars: CHARS, per: PER, extra: BLANK_WRITE });
  const files = {};
  for (let k = 0; k < pages.length; k++) {
    files[pages[k]] = path.join(out, `${prefix}-p${pages[k]}.png`);
    await page.locator(".page").nth(k).screenshot({ path: files[pages[k]] });
  }
  return files;
}

const sheets = await fill(sheetDocument(L, null, "손글씨 모으기 양식"), BLANK, 97, "sheet");
const active = new Set(REWRITE.map((c) => CHARS.indexOf(c)));
const rw = await fill(sheetDocument(L, active, `다시 쓰기 종이 (${REWRITE.length}자)`), [], 555, "rewrite");
const sheet = sheets[1];
// 예전 양식(속이 꽉 찬 검은 네모 모서리)도 계속 읽혀야 한다
const legacyHtml = sheetDocument(L, null, "손글씨 모으기 양식").replace(/z M[^"]*z" fill="#000" fill-rule="evenodd"/g, 'z" fill="#000"');
const legacy = await fill(legacyHtml, BLANK, 97, "legacy");

// 사진처럼 만들기: 바닥 위에 종이를 놓고 기울이고, 한쪽을 어둡게
const photo = await browser.newPage({ viewport: { width: 1500, height: 2000 } });
const NOISE = `<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='1.8' numOctaves='2'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0.9 0'/></filter><rect width='300' height='300' filter='url(%23n)'/></svg>`;
async function makePhoto(src, file, t) {
  const b64 = fs.readFileSync(src).toString("base64");
  const scale = t.scale || 1;
  await photo.setViewportSize({ width: 1500 * scale, height: 2000 * scale });
  await photo.setContent(`<body style="margin:0;height:${2000 * scale}px;overflow:hidden;background:${t.bg};perspective:${2200 * scale}px">
    <img src="data:image/png;base64,${b64}" style="position:absolute;left:50%;top:50%;width:${t.w * scale}px;
      transform:translate(-50%,-50%) ${t.tf};box-shadow:0 8px 30px rgba(0,0,0,.35);filter:${t.filter || "none"}">
    <div style="position:absolute;inset:0;background:${t.shade}"></div>
    ${t.noise ? `<div style="position:absolute;inset:0;opacity:${t.noise};mix-blend-mode:overlay;background:url(&quot;data:image/svg+xml,${NOISE}&quot;)"></div>` : ""}</body>`);
  await photo.waitForTimeout(150);
  await photo.screenshot({ path: file, type: "jpeg", quality: t.q || 85 });
}
const base = { bg: "#6d5d4c", w: 1250, tf: "", shade: "none" };
const cases = {
  "p1-straight": [sheet, base],
  "p1-tilted": [sheet, { ...base, bg: "#5b4b3c", w: 1200, tf: "rotateX(12deg) rotateY(-7deg) rotate(-8deg)", shade: "linear-gradient(120deg, rgba(0,0,0,0) 30%, rgba(0,0,0,.28))" }],
  "p1-upside": [sheet, { ...base, bg: "#404a52", w: 1200, tf: "rotate(176deg)" }],
  "p1-lightbg": [sheet, { ...base, bg: "#e9e6df", w: 1150, tf: "rotate(4deg)", shade: "radial-gradient(circle at 20% 10%, rgba(255,255,255,.2), rgba(0,0,0,.18))" }],
  "hard-blur": [sheet, { ...base, w: 1200, tf: "rotate(-5deg)", filter: "blur(1.2px)" }],
  "hard-dark": [sheet, { ...base, bg: "#3a3029", w: 1200, tf: "rotateX(10deg) rotate(3deg)", shade: "rgba(0,0,0,.45)", noise: 0.5, q: 60 }],
  "hard-steep": [sheet, { ...base, w: 1250, tf: "rotateX(28deg) rotateY(10deg) rotate(-4deg)" }],
  "hard-warm": [sheet, { ...base, bg: "#7a6040", w: 1200, tf: "rotate(8deg)", shade: "linear-gradient(90deg, rgba(0,0,0,.35), rgba(0,0,0,0) 60%)", filter: "sepia(.6) saturate(1.4)" }],
  "hard-sideways": [sheet, { ...base, bg: "#555", w: 1000, tf: "rotate(88deg)" }],
  "hard-lowjpeg": [sheet, { ...base, w: 1150, tf: "rotate(2deg)", q: 30 }],
  // 휴대폰 사진처럼 큰 사진 (긴 변 4000px)
  "hard-bigphoto": [sheet, { ...base, w: 1200, tf: "rotate(-3deg)", scale: 2, noise: 0.3, q: 75 }],
  // 모서리 하나가 사진 밖으로 잘린 경우: 잘못 자르지 말고 "찾지 못함"이라고 해야 한다
  "bad-cropped": [sheet, { ...base, bg: "#555", w: 1400, tf: "rotate(88deg)" }],
  "p2-tilted": [sheets[2], { ...base, bg: "#404a52", w: 1200, tf: "rotateX(-9deg) rotate(7deg)", shade: "linear-gradient(60deg, rgba(0,0,0,.2), rgba(0,0,0,0) 50%)" }],
  "p3-tilted": [sheets[3], { ...base, w: 1180, tf: "rotateY(9deg) rotate(-6deg)" }],
  // 4장: 영문(선택)만 있는 마지막 장
  "legacy-p1": [legacy[1], { ...base, bg: "#5b4b3c", w: 1200, tf: "rotateX(10deg) rotate(-6deg)" }],
  "p4-tilted": [sheets[4], { ...base, bg: "#5b4b3c", w: 1200, tf: "rotateX(7deg) rotate(5deg)" }],
};
// 다시 쓰기 종이: 담은 글자가 있는 장만 나온다
for (const [n, f] of Object.entries(rw)) cases[`rw-p${n}`] = [f, { ...base, bg: "#5b4b3c", w: 1200, tf: `rotateX(8deg) rotate(${4 + +n}deg)` }];
for (const [name, [src, t]] of Object.entries(cases)) await makePhoto(src, path.join(out, name + ".jpg"), t);
fs.copyFileSync(path.join(out, "p1-tilted.jpg"), path.join(root, "cutter", "sample.jpg"));
await browser.close();
console.log("photos:", Object.keys(cases).join(", "));
