// 4단계: 모은 글씨를 가지런히 맞추고, 윤곽선으로 따서 글꼴 파일(.ttf)로 만든다.
// 모두 브라우저 안에서 계산하며, 인터넷으로 보내는 것은 없다.
"use strict";

const EM = 1000, ASC = 880, DESC = -120;
// 글자 종류별 맞춤 규칙 (단위: 글꼴 1000분의 1)
const FIT = {
  hangul: { size: 800, cy: 330 },   // 한글 한 글자: 가장 긴 변을 800으로, 가운데를 330 높이에
  jamo: { size: 640, cy: 330 },     // 홀로 쓴 자음(ㅋ, ㅎ …): 조금 작게
  tall: { height: 700 },            // 숫자, ? !: 높이 700, 바닥을 기준선(0)에
};
const kindOf = (ch) => {
  const c = ch.codePointAt(0);
  if (c >= 0xac00 && c <= 0xd7a3) return "hangul";
  if (c >= 0x3131 && c <= 0x318e) return "jamo";
  if (ch === "." || ch === ",") return "dot";
  if (/^[0-9?!]$/.test(ch)) return "tall";
  if (/^[A-Za-z]$/.test(ch)) return "latin";
  return "sym";
};
// 영문과 기호는 한글과 같은 배율(쓴 크기 그대로)로 두고, 높이만 글자 종류에 맞춘다 (글꼴 단위)
const CAP = 700;                                   // 대문자·숫자 높이
const DESCENDERS = "gjpqy";                        // 기준선 아래로 내려가는 소문자
const SYM_PLACE = {                                // 기호의 세로 자리: top 위쪽 끝 / mid 가운데 / base 바닥 / low 바닥을 기준선 아래로
  top: "‘’“”'\"^`*", mid: "-+=~<>♡☆○", bracket: "()[]{}/\\|", low: ";", under: "_",
};

// ---------- 그림 → 잉크 배열 ----------
async function glyphAlpha(png) {
  const img = new Image();
  img.src = png;
  await img.decode();
  const s = img.naturalWidth, c = document.createElement("canvas");
  c.width = c.height = s;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, s, s).data, a = new Float32Array(s * s);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255;
  return { a, s };
}
function inkBounds({ a, s }) {
  let x0 = s, y0 = s, x1 = -1, y1 = -1;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (a[y * s + x] >= 0.5) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

// ---------- 획 굵기 재기와 고르게 맞추기 ----------
// 획 굵기(픽셀) ≈ 2 × 잉크 넓이 ÷ 잉크 둘레  (가늘고 긴 획이면 둘레가 길이의 두 배쯤이므로)
function strokeWidth({ a, s }) {
  let area = 0, per = 0;
  const ink = (x, y) => x >= 0 && y >= 0 && x < s && y < s && a[y * s + x] >= 0.5;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    if (!ink(x, y)) continue;
    area++;
    per += !ink(x - 1, y) + !ink(x + 1, y) + !ink(x, y - 1) + !ink(x, y + 1);
  }
  return per ? (2 * area) / per : 0;
}
// 정확한 유클리드 거리 변환 (Felzenszwalb): 각 칸에서 가장 가까운 "on" 칸까지 거리
function distanceTo(on, S) {
  const INF = 1e10, g = new Float32Array(S * S), f = new Float32Array(S), d = new Float32Array(S);
  const v = new Int32Array(S), z = new Float32Array(S + 1);
  for (let i = 0; i < S * S; i++) g[i] = on[i] ? 0 : INF;
  const line = (base, stride) => {
    for (let q = 0; q < S; q++) f[q] = g[base + q * stride];
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < S; q++) {
      const fq = f[q] + q * q;
      let t = (fq - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
      while (t <= z[k]) { k--; t = (fq - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k])); }
      k++; v[k] = q; z[k] = t; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < S; q++) { while (z[k + 1] < q) k++; const dq = q - v[k]; d[q] = dq * dq + f[v[k]]; }
    for (let q = 0; q < S; q++) g[base + q * stride] = d[q];
  };
  for (let x = 0; x < S; x++) line(x, S);
  for (let y = 0; y < S; y++) line(y * S, 1);
  for (let i = 0; i < S * S; i++) g[i] = Math.sqrt(g[i]);
  return g;
}
// 획을 r픽셀만큼 양쪽으로 굵게(r>0) 또는 가늘게(r<0) 한다.
// 1픽셀 단위로는 반 픽셀 차이를 못 맞추므로 K배로 키운 그림에서 다듬고, 키운 그림을 그대로 돌려준다.
// 거리 계산은 오래 걸리므로 글자마다 한 번만 하고(prepareThickness), r만 바꿔 여러 번 쓴다(applyThickness)
const THICK_K = 2, MAX_GROW = 8;
// grow: 이 글자에서 굵게 할 수 있는 최대 픽셀 (여백을 그만큼만 두어 계산을 줄인다)
function prepareThickness({ a, s }, grow = MAX_GROW) {
  const K = THICK_K, pad = Math.ceil(Math.max(0, grow) * K) + 2, n = s * K, S = n + pad * 2, inside = new Uint8Array(S * S);
  for (let y = 0; y < n; y++) {
    const sy = Math.min(s - 1.001, Math.max(0, (y + 0.5) / K - 0.5)), y0 = sy | 0, fy = sy - y0;
    for (let x = 0; x < n; x++) {
      const sx = Math.min(s - 1.001, Math.max(0, (x + 0.5) / K - 0.5)), x0 = sx | 0, fx = sx - x0, i = y0 * s + x0;
      const val = (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + s] * (1 - fx) + a[i + s + 1] * fx) * fy;
      inside[(y + pad) * S + x + pad] = val >= 0.5 ? 1 : 0;
    }
  }
  return { inside, S, K, dOut: null, dIn: null };
}
function applyThickness(p, r) {
  const { inside, S, K } = p, rk = r * K, out = new Float32Array(S * S);
  if (rk >= 0) {
    // 잉크 칸 가운데에서 경계까지 0.5, 그 경계를 rk만큼 밖으로: 잉크 칸은 1, 가장자리는 1칸 폭으로 부드럽게
    const d = p.dOut || (p.dOut = distanceTo(inside, S)); // 잉크까지 거리
    for (let i = 0; i < S * S; i++) { const v = rk + 1 - d[i]; out[i] = v <= 0 ? 0 : v >= 1 ? 1 : v; }
  } else {
    if (!p.dIn) { const bg = new Uint8Array(S * S); for (let i = 0; i < S * S; i++) bg[i] = 1 - inside[i]; p.dIn = distanceTo(bg, S); }
    const d = p.dIn; // 바탕까지 거리
    for (let i = 0; i < S * S; i++) { if (!inside[i]) continue; const v = d[i] + rk; out[i] = v <= 0 ? 0 : v >= 1 ? 1 : v; }
  }
  return { a: out, s: S, k: K };
}
function adjustThickness(alpha, r) { return applyThickness(prepareThickness(alpha), r); }
// ---------- 크기와 자리 (손글씨 느낌은 살리고 글줄은 반듯하게) ----------
// 한글을 모음 모양(세로 ㅏ류 / 가로 ㅗ류 / 섞임 ㅘ류)과 받침 유무로 6묶음으로 나눈다.
// 같은 묶음끼리는 크기를 비슷하게 맞추되, 묶음마다의 차이(받침 있는 글자가 더 큰 것 등)와
// 글자마다의 모양(가로세로 비율, 기울기)은 쓴 그대로 둔다.
const V_JUNG = new Set([0, 1, 2, 3, 4, 5, 6, 7, 20]), H_JUNG = new Set([8, 12, 13, 17, 18]);
function hangulClass(ch) {
  const c = ch.codePointAt(0) - 0xac00, j = Math.floor(c / 28) % 21, t = V_JUNG.has(j) ? 0 : H_JUNG.has(j) ? 1 : 2;
  return t * 2 + (c % 28 > 0 ? 1 : 0);
}
// 잉크 상자, 크기(상자 넓이의 제곱근), 무게중심(잉크가 몰린 가운데)
function inkStats(alpha) {
  const b = inkBounds(alpha);
  if (!b) return null;
  const { a, s } = alpha;
  let m = 0, sx = 0, sy = 0;
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) { const v = a[y * s + x]; if (v > 0.2) { m += v; sx += v * x; sy += v * y; } }
  return { b, z: Math.sqrt((b.x1 - b.x0) * (b.y1 - b.y0)), mx: sx / m + 0.5, my: sy / m + 0.5 };
}
function inkFill(alpha, b) { // 잉크 상자 안에서 잉크가 차지하는 비율 (높으면 획이 뭉친 것)
  let n = 0;
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) if (alpha.a[y * alpha.s + x] >= 0.5) n++;
  return n / ((b.x1 - b.x0) * (b.y1 - b.y0));
}
const HAN = { size: 640, cy: 345, max: 900 }; // 한글 보통 크기(상자 넓이의 제곱근), 무게중심 높이, 가장 긴 변 상한
const FILL_MAX = 0.42;                          // 이보다 잉크가 빽빽하면 굵게 하지 않는다
// 묶음별 보통 크기: {hand: {all, c:[6]}, ai: {...}, even: 0~1}. 글꼴을 만들기 전에 setSizeStats로 정한다
// prop: 비례 폭(글자마다 잉크 폭 + 양옆 여백) / false면 모든 한글 폭 1000
let SIZE_STATS = null;
function setSizeStats(st) { SIZE_STATS = st; }
const PROP = { side: 70, min: 420 }; // 비례 폭일 때 양옆 여백과 가장 좁은 폭 (글꼴 단위)
async function measureSizes(glyphs) {
  const by = [[], [], [], [], [], []], all = [];
  for (const g of glyphs) {
    if (kindOf(g.char) !== "hangul") continue;
    const st = inkStats(await glyphAlpha(g.png));
    if (st) { by[hangulClass(g.char)].push(st.z); all.push(st.z); }
  }
  const med = (v) => { const t = [...v].sort((p, q) => p - q); return t.length ? t[t.length >> 1] : 0; };
  return { all: med(all), c: by.map((v) => (v.length >= 3 ? med(v) : 0)) };
}
// 한글 한 글자의 배율(글꼴 단위 ÷ 픽셀). even 0: 묶음 안에서 쓴 크기 그대로, 1: 묶음 크기로 모두 같게
function hangulScale(ch, st, src) {
  const S = SIZE_STATS, k = hangulClass(ch), side = Math.max(st.b.x1 - st.b.x0, st.b.y1 - st.b.y0);
  let sc;
  if (!S || !S[src] || !S[src].all) sc = (HAN.size * 1.15) / side;
  else {
    const hand = S.hand && S.hand.all ? S.hand : S[src], m = S[src].c[k] || S[src].all;
    const T = (HAN.size * (hand.c[k] || hand.all)) / hand.all; // 이 묶음이 글꼴에서 가질 보통 크기
    sc = (T / m) * Math.pow(m / st.z, S.even);
  }
  return Math.min(sc, HAN.max / side);
}
// 직접 쓴 한글의 보통 배율 (영문·기호가 따른다)
function handScale() {
  const S = SIZE_STATS;
  return S && S.hand && S.hand.all ? HAN.size / S.hand.all : 0;
}
function glyphScale(ch, st, src) {
  const kind = kindOf(ch), bw = st.b.x1 - st.b.x0, bh = st.b.y1 - st.b.y0;
  if (kind === "latin") return handScale() || (FIT.tall.height * (/[a-z]/.test(ch) && !"bdfhklt".includes(ch) ? 0.65 : 1)) / bh;
  if (kind === "sym") return handScale() || 420 / Math.max(bw, bh);
  if (kind === "hangul") return hangulScale(ch, st, src);
  if (kind === "jamo") return FIT.jamo.size / Math.max(bw, bh);
  if (kind === "tall") return FIT.tall.height / bh;
  return 0; // 마침표·쉼표는 한글 배율을 따른다
}
// 직접 쓴 한글의 보통 획 굵기(글꼴 단위). 굵기를 고르게 맞출 때의 기준
async function medianStrokeWidth(glyphs) {
  const ws = [];
  for (const g of glyphs) {
    if (kindOf(g.char) !== "hangul") continue;
    const al = await glyphAlpha(g.png), st = inkStats(al);
    if (st) ws.push(strokeWidth(al) * hangulScale(g.char, st, g.ai ? "ai" : "hand"));
  }
  ws.sort((p, q) => p - q);
  return ws.length ? ws[ws.length >> 1] : 0;
}

// ---------- 윤곽선 따기 (마칭 스퀘어) ----------
// 잉크 0.5 경계를 따라 닫힌 선들을 만든다. 잉크가 늘 진행 방향 왼쪽에 오도록 이어서
// 바깥 윤곽과 구멍(ㅇ의 안쪽 등)의 방향이 자동으로 반대가 된다.
function traceContours({ a, s }) {
  const W = s + 2, v = new Float32Array(W * W); // 가장자리를 0으로 한 칸 두른다
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) v[(y + 1) * W + x + 1] = a[y * s + x];
  const T = 0.5, lerp = (p, q) => (T - p) / (q - p);
  // 칸 (x,y)의 네 변 위 교차점: 0 위, 1 오른쪽, 2 아래, 3 왼쪽
  const edgePt = (x, y, e) => {
    const tl = v[y * W + x], tr = v[y * W + x + 1], br = v[(y + 1) * W + x + 1], bl = v[(y + 1) * W + x];
    if (e === 0) return [x + lerp(tl, tr), y];
    if (e === 1) return [x + 1, y + lerp(tr, br)];
    if (e === 2) return [x + lerp(bl, br), y + 1];
    return [x, y + lerp(tl, bl)];
  };
  const edgeKey = (x, y, e) => (e === 0 ? `h${x},${y}` : e === 2 ? `h${x},${y + 1}` : e === 3 ? `v${x},${y}` : `v${x + 1},${y}`);
  // 경우별 선분(들어오는 변 → 나가는 변), 잉크가 왼쪽
  const SEG = {
    1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[1, 0]], 6: [[2, 0]], 7: [[3, 0]], 8: [[0, 3]],
    9: [[0, 2]], 11: [[0, 1]], 12: [[1, 3]], 13: [[1, 2]], 14: [[2, 3]],
  };
  const next = new Map(), pts = new Map();
  for (let y = 0; y < W - 1; y++) for (let x = 0; x < W - 1; x++) {
    const tl = v[y * W + x] >= T, tr = v[y * W + x + 1] >= T, br = v[(y + 1) * W + x + 1] >= T, bl = v[(y + 1) * W + x] >= T;
    const code = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
    if (code === 0 || code === 15) continue;
    let segs = SEG[code];
    if (code === 5 || code === 10) {
      const center = (v[y * W + x] + v[y * W + x + 1] + v[(y + 1) * W + x + 1] + v[(y + 1) * W + x]) / 4 >= T;
      if (code === 5) segs = center ? [[3, 0], [1, 2]] : [[3, 2], [1, 0]];
      else segs = center ? [[0, 1], [2, 3]] : [[0, 3], [2, 1]];
    }
    for (const [ein, eout] of segs) {
      const kin = edgeKey(x, y, ein), kout = edgeKey(x, y, eout);
      next.set(kin, kout);
      if (!pts.has(kin)) pts.set(kin, edgePt(x, y, ein));
      if (!pts.has(kout)) pts.set(kout, edgePt(x, y, eout));
    }
  }
  const loops = [], used = new Set();
  for (const start of next.keys()) {
    if (used.has(start)) continue;
    const loop = [];
    let k = start;
    while (k && !used.has(k)) { used.add(k); const p = pts.get(k); loop.push([p[0] - 1, p[1] - 1]); k = next.get(k); }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}
const area = (poly) => { let s = 0; for (let i = 0; i < poly.length; i++) { const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % poly.length]; s += x0 * y1 - x1 * y0; } return s / 2; };
// 점을 줄인다 (더글러스-퍼커): 모양은 거의 그대로 두고 점 수를 크게 줄인다
function simplify(poly, eps) {
  if (poly.length < 8) return poly;
  // 닫힌 선이므로 가장 먼 두 점으로 나눠서 각각 줄인다
  let far = 0, fd = -1;
  for (let i = 1; i < poly.length; i++) { const d = (poly[i][0] - poly[0][0]) ** 2 + (poly[i][1] - poly[0][1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const rdp = (pts) => {
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [i, j] = stack.pop();
      const [ax, ay] = pts[i], [bx, by] = pts[j], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
      let best = -1, bd = 0;
      for (let k = i + 1; k < j; k++) {
        const t = Math.max(0, Math.min(1, ((pts[k][0] - ax) * dx + (pts[k][1] - ay) * dy) / L2));
        const d = Math.hypot(pts[k][0] - ax - t * dx, pts[k][1] - ay - t * dy);
        if (d > bd) { bd = d; best = k; }
      }
      if (bd > eps) { keep[best] = 1; stack.push([i, best], [best, j]); }
    }
    return pts.filter((_, k) => keep[k]);
  };
  const a1 = rdp(poly.slice(0, far + 1)), a2 = rdp(poly.slice(far).concat([poly[0]]));
  return a1.slice(0, -1).concat(a2.slice(0, -1));
}

// ---------- 부드럽게 다듬기 ----------
// 1) 잉크 그림을 살짝 흐리게 해 들쭉날쭉한 가장자리와 작은 돌기를 없앤다 (가우스 흐림, 가로·세로 따로)
function blurAlpha({ a, s, k }, sigma) {
  if (sigma < 0.3) return { a, s, k };
  // 같은 폭의 상자 흐림을 세 번 하면 가우스 흐림과 거의 같다 (흐림 정도와 상관없이 빠르다)
  const r = Math.max(1, Math.round(Math.sqrt((4 * sigma * sigma) / 3 + 0.25) - 0.5)), w = 2 * r + 1;
  let cur = Float32Array.from(a), tmp = new Float32Array(s * s);
  const pass = (src, dst, stride, step) => {
    for (let l = 0; l < s; l++) {
      const base = l * stride;
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += src[base + Math.min(s - 1, Math.max(0, i)) * step];
      for (let i = 0; i < s; i++) {
        dst[base + i * step] = acc / w;
        acc += src[base + Math.min(s - 1, i + r + 1) * step] - src[base + Math.max(0, i - r) * step];
      }
    }
  };
  for (let t = 0; t < 3; t++) { pass(cur, tmp, s, 1); pass(tmp, cur, 1, s); }
  return { a: cur, s, k };
}
// 2) 윤곽선의 오르내림을 고르게 한다 (토빈 방식: 당기고 밀기를 번갈아 해서 글자가 쪼그라들지 않는다)
function smoothLoop(loop, iters) {
  let p = loop;
  const step = (pts, f) => pts.map((q, i) => {
    const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length];
    return [q[0] + f * ((a[0] + b[0]) / 2 - q[0]), q[1] + f * ((a[1] + b[1]) / 2 - q[1])];
  });
  for (let t = 0; t < iters; t++) p = step(step(p, 0.5), -0.53);
  return p;
}

// ---------- 가지런히 맞추기 ----------
// 글자 하나를 글꼴 좌표(위쪽이 +)의 윤곽선과 폭으로 바꾼다
// smooth: 0(그대로) ~ 1(가장 부드럽게). 0보다 크면 윤곽선을 곡선으로 저장한다 (3단계)
// s0: 원래 그림 1픽셀당 글꼴 단위 (굵기 맞추느라 K배 키웠으면 여기서 나눈다)
function placeGlyph(ch, alpha, s0, smooth = 0) {
  if (smooth > 0) alpha = blurAlpha(alpha, Math.min(smooth * 0.9 * (alpha.k || 1), strokeWidth(alpha) * 0.3));
  const st = inkStats(alpha);
  if (!st) return null;
  const b = st.b, bw = b.x1 - b.x0, bh = b.y1 - b.y0, kind = kindOf(ch), s = s0 / (alpha.k || 1);
  let ox, oy, adv; // 글꼴 x = (px - b.x0) * s + ox, 글꼴 y = oy - (py - b.y0) * s
  if (kind === "hangul" || kind === "jamo") {
    // 높이: 무게중심을 정해진 높이에 둔다 (모양이 들쭉날쭉해도 글줄이 흔들리지 않는다)
    oy = HAN.cy + (st.my - b.y0) * s;
    if (SIZE_STATS && SIZE_STATS.prop) {
      // 비례 폭: 잉크 폭에 양옆 여백을 더한다. 아주 좁은 글자(이, 1 …)는 가운데에 두고 최소 폭을 준다
      adv = Math.round(Math.max(bw * s + PROP.side * 2, PROP.min));
      ox = (adv - bw * s) / 2;
    } else {
      // 고정 폭: 무게중심을 글자 폭 가운데에
      adv = EM;
      ox = EM / 2 - (st.mx - b.x0) * s;
      ox = Math.min(Math.max(ox, 30), Math.max(30, EM - 30 - bw * s)); // 옆 글자 자리로 넘치지 않게
    }
  } else if (kind === "tall") {
    const side = 70;
    adv = Math.round(bw * s + side * 2);
    ox = side; oy = bh * s;
  } else if (kind === "latin" || kind === "sym") {
    const side = 60, h = bh * s;
    adv = Math.round(bw * s + side * 2);
    ox = side;
    if (kind === "latin") oy = DESCENDERS.includes(ch) ? h * 0.72 : h;          // 바닥을 기준선에 (g j p q y는 28% 내려감)
    else if (SYM_PLACE.top.includes(ch)) oy = CAP;                              // 위쪽 끝을 대문자 높이에
    else if (SYM_PLACE.mid.includes(ch)) oy = 320 + h / 2;                      // 가운데를 한글 가운데쯤에
    else if (SYM_PLACE.bracket.includes(ch)) oy = 290 + h / 2;                  // 괄호는 조금 아래로 (기준선 아래까지 내려감)
    else if (SYM_PLACE.low.includes(ch)) oy = h * 0.8;                          // ; 는 쉼표처럼 조금 내려감
    else if (SYM_PLACE.under.includes(ch)) oy = -40;                            // _ 는 기준선 아래
    else oy = h;                                                                // # $ % & @ ₩ : 는 바닥을 기준선에
  } else {
    const side = 90;
    adv = Math.round(bw * s + side * 2);
    ox = side;
    oy = ch === "." ? bh * s : 140; // 마침표는 기준선 위, 쉼표는 기준선 아래로 조금 내려간다
  }
  const k = alpha.k || 1; // 굵기를 맞추느라 키운 그림이면 그만큼 기준도 키운다
  const loops = traceContours(alpha)
    .filter((l) => Math.abs(area(l)) > 4 * k * k)
    .map((l) => (smooth > 0 ? smoothLoop(l, Math.round(1 + smooth * 5)) : l))
    .map((l) => simplify(l, 0.45 * k * (1 + 0.6 * smooth)).map(([x, y]) => [Math.round((x - b.x0) * s + ox), Math.round(oy - (y - b.y0) * s)]))
    .map((l) => l.filter((p, i) => { const q = l[(i + l.length - 1) % l.length]; return p[0] !== q[0] || p[1] !== q[1]; }))
    .filter((l) => l.length >= 3);
  return { ch, adv, loops, scale: s, curve: smooth > 0 };
}

// 모인 글자 전체를 맞춘다. glyphs: [{char, png, ai?}]
// even: 획 굵기를 글꼴 단위 even(예: 30)으로 고르게 맞춘다. 0이면 그대로 둔다
// smooth: 0~1 부드럽게 다듬기
async function buildGlyphSet(glyphs, onProgress, even = 0, smooth = 0) {
  const items = [];
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i], ch = g.char, kind = kindOf(ch);
    let alpha = await glyphAlpha(g.png);
    const st = inkStats(alpha);
    if (!st) continue;
    const s0 = glyphScale(ch, st, g.ai ? "ai" : "hand");
    let crowded = inkFill(alpha, st.b) > FILL_MAX;
    if (even && kind !== "dot") {
      // 지금 굵기(픽셀)와 원하는 굵기(글꼴 단위 → 이 글자 배율로 픽셀)의 차이의 반만큼 양쪽으로.
      // 한 번 맞춘 뒤 다시 재어 남은 차이만큼 한 번 더 고친다 (±1.5픽셀 안에서)
      const w = strokeWidth(alpha), r1 = Math.max(-w * 0.45, Math.min(MAX_GROW, (even / s0 - w) / 2));
      const lim = (r) => Math.max(-w * 0.45, Math.min(r1 + 1.5, MAX_GROW, r));
      const prep = prepareThickness(alpha, r1 + 1.5);
      let r = r1, adj = applyThickness(prep, r), b2 = inkBounds(adj);
      if (b2) {
        const now = (strokeWidth(adj) / prep.K) * s0; // 키운 그림의 굵기 → 원래 픽셀 → 글꼴 단위
        r = lim(r + (even - now) / s0 / 2);
        adj = applyThickness(prep, r); b2 = inkBounds(adj);
      }
      // 획이 많은 글자는 굵게 하면 획끼리 붙는다: 잉크가 빽빽하면 굵히는 양을 줄인다
      for (let t = 0; t < 2 && r > 0 && b2 && inkFill(adj, b2) > FILL_MAX; t++) { r *= 0.5; adj = applyThickness(prep, r); b2 = inkBounds(adj); }
      if (b2 && inkFill(adj, b2) > FILL_MAX) crowded = true;
      alpha = adj;
    }
    items.push({ ch, alpha, s0, crowded });
    if (onProgress && i % 20 === 0) onProgress(i, glyphs.length);
  }
  // 마침표·쉼표는 크기를 늘리면 안 되므로, 한글 글자들의 보통 배율을 그대로 쓴다
  const hs = items.filter((x) => kindOf(x.ch) === "hangul").map((x) => x.s0).sort((p, q) => p - q);
  const dotScale = hs.length ? hs[hs.length >> 1] : 5;
  return items.map((x) => {
    const g = placeGlyph(x.ch, x.alpha, x.s0 || dotScale, smooth);
    if (g) g.crowded = x.crowded;
    return g;
  }).filter(Boolean);
}

// ---------- 영문을 직접 쓰지 않았을 때: 나눔손글씨 붓 (SIL OFL 1.1) ----------
// cutter/fallback/latin.json: A–Z, a–z의 윤곽선(트루타입 점, 곡선 표시)과 폭
const FALLBACK = /*FALLBACK*/null;
const FALLBACK_CAP = 650; // 나눔손글씨 붓의 대문자 높이(약 480)를 이 높이로 키운다
function fallbackGlyph(ch) {
  const g = FALLBACK && FALLBACK.glyphs[ch];
  if (!g) return null;
  const hb = FALLBACK.glyphs.H.contours.flat(), capH = Math.max(...hb.map((p) => p[1])) - Math.min(...hb.map((p) => p[1]));
  const k = FALLBACK_CAP / capH;
  return {
    ch, adv: Math.round(g.adv * k), curve: false, fallback: true, scale: k,
    loops: g.contours.map((c) => c.map(([x, y]) => [Math.round(x * k), Math.round(y * k)])),
    on: g.contours.map((c) => c.map((p) => p[2] === 1)),
  };
}

// ---------- TTF 파일 쓰기 ----------
class Buf {
  constructor() { this.b = []; }
  u8(v) { this.b.push(v & 255); return this; }
  u16(v) { return this.u8(v >> 8).u8(v); }
  i16(v) { return this.u16(v < 0 ? v + 65536 : v); }
  u32(v) { return this.u16(Math.floor(v / 65536) & 65535).u16(v & 65535); }
  tag(t) { for (const c of t) this.u8(c.charCodeAt(0)); return this; }
  bytes(a) { for (const x of a) this.b.push(x); return this; }
  pad4() { while (this.b.length % 4) this.b.push(0); return this; }
  get length() { return this.b.length; }
}
const checksum = (bytes) => { let s = 0; for (let i = 0; i < bytes.length; i += 4) s = (s + ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0) >>> 0; return s; };
const utf16be = (str) => { const o = []; for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); o.push(c >> 8, c & 255); } return o; };

// set: buildGlyphSet 결과, name: 글꼴 이름(한글 가능)
function buildTTF(set, name) {
  const asciiName = /^[\x20-\x7e]+$/.test(name) ? name : "Handwriting";
  const psName = asciiName.replace(/[^A-Za-z0-9-]/g, "").slice(0, 50) || "Handwriting";
  // 글리프 목록: 0 .notdef, 1 공백, 그다음 글자들 (코드 순서)
  const chars = set.slice().sort((p, q) => p.ch.codePointAt(0) - q.ch.codePointAt(0));
  const notdef = { adv: 600, loops: [[[80, 0], [80, 700], [520, 700], [520, 0]], [[140, 60], [460, 60], [460, 640], [140, 640]]] };
  const space = { adv: 320, loops: [] };
  const all = [notdef, space, ...chars];
  const bbox = (g) => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const l of g.loops) for (const [x, y] of l) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return g.loops.length ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: 0, y1: 0 };
  };

  // glyf / loca
  const glyf = new Buf(), loca = [];
  let maxPts = 0, maxCont = 0, fx0 = 0, fy0 = 0, fx1 = 0, fy1 = 0, minLsb = 1e9, minRsb = 1e9, maxExt = 0;
  for (const g of all) {
    loca.push(glyf.length);
    g.box = bbox(g);
    if (!g.loops.length) continue;
    // 트루타입은 바깥 윤곽이 시계 방향이어야 한다. 가장 큰 윤곽을 보고 전체 방향을 맞춘다
    const big = g.loops.reduce((p, q) => (Math.abs(area(q)) > Math.abs(area(p)) ? q : p));
    const rev = area(big) > 0;
    const loops = rev ? g.loops.map((l) => l.slice().reverse()) : g.loops;
    // 점마다 곡선 위/밖 표시가 있는 글자(나눔손글씨 붓 영문)는 그대로 쓴다
    const on = g.on ? (rev ? g.on.map((l) => l.slice().reverse()) : g.on).flat() : null;
    const { x0, y0, x1, y1 } = g.box;
    glyf.i16(loops.length).i16(x0).i16(y0).i16(x1).i16(y1);
    let n = 0;
    for (const l of loops) { n += l.length; glyf.u16(n - 1); }
    glyf.u16(0); // 힌트 명령 없음
    // 부드럽게 다듬은 글자는 모든 점을 곡선 밖 조절점으로: 선이 이웃한 두 점의 가운데를 지나는 매끄러운 2차 곡선이 된다
    for (let i = 0; i < n; i++) glyf.u8(on ? (on[i] ? 1 : 0) : g.curve ? 0 : 1);
    let px = 0, py = 0;
    for (const l of loops) for (const [x] of l) { glyf.i16(x - px); px = x; }
    for (const l of loops) for (const [, y] of l) { glyf.i16(y - py); py = y; }
    glyf.pad4();
    maxPts = Math.max(maxPts, n); maxCont = Math.max(maxCont, loops.length);
    fx0 = Math.min(fx0, x0); fy0 = Math.min(fy0, y0); fx1 = Math.max(fx1, x1); fy1 = Math.max(fy1, y1);
    minLsb = Math.min(minLsb, x0); minRsb = Math.min(minRsb, g.adv - x1); maxExt = Math.max(maxExt, x1);
  }
  loca.push(glyf.length);
  if (minLsb === 1e9) { minLsb = 0; minRsb = 0; }

  const n = all.length;
  const now = Math.floor(Date.now() / 1000) + 2082844800; // 1904년부터 센 초
  const head = new Buf().u32(0x00010000).u32(0x00010000).u32(0).u32(0x5f0f3cf5).u16(0x000b).u16(EM)
    .u32(Math.floor(now / 4294967296)).u32(now >>> 0).u32(Math.floor(now / 4294967296)).u32(now >>> 0)
    .i16(fx0).i16(fy0).i16(fx1).i16(fy1).u16(0).u16(8).i16(2).i16(1).i16(0);
  const hhea = new Buf().u32(0x00010000).i16(ASC).i16(DESC).i16(0).u16(Math.max(...all.map((g) => g.adv)))
    .i16(minLsb).i16(minRsb).i16(maxExt).i16(1).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).u16(n);
  const maxp = new Buf().u32(0x00010000).u16(n).u16(maxPts).u16(maxCont).u16(0).u16(0).u16(2)
    .u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0);
  const hmtx = new Buf();
  for (const g of all) hmtx.u16(g.adv).i16(g.box.x0);
  const locaB = new Buf();
  for (const o of loca) locaB.u32(o);

  // cmap: 글자 코드 → 글리프 번호 (포맷 4, 글자마다 한 구간)
  // 코드와 글리프 번호가 함께 1씩 늘어나는 글자들은 한 구간으로 묶는다
  // (글자마다 한 구간이면 한글 1만 자에서 표 길이가 16비트를 넘는다)
  const map = [[32, 1], ...chars.map((g, i) => [g.ch.codePointAt(0), i + 2])];
  const segs = [];
  for (const [c, gid] of map) {
    const d = (gid - c + 65536) % 65536, last = segs[segs.length - 1];
    if (last && c === last.e + 1 && d === last.d) last.e = c;
    else segs.push({ s: c, e: c, d });
  }
  segs.push({ s: 0xffff, e: 0xffff, d: 1 });
  const segX2 = segs.length * 2, sr = 2 * 2 ** Math.floor(Math.log2(segs.length));
  const sub = new Buf().u16(4).u16(16 + segs.length * 8).u16(0).u16(segX2).u16(sr).u16(Math.log2(sr / 2)).u16(segX2 - sr);
  for (const g of segs) sub.u16(g.e);
  sub.u16(0);
  for (const g of segs) sub.u16(g.s);
  for (const g of segs) sub.u16(g.d);
  for (const g of segs) sub.u16(0);
  const cmap = new Buf().u16(0).u16(2).u16(0).u16(3).u32(20).u16(3).u16(1).u32(20).bytes(sub.b);

  // name: 영어 기록과 (한글 이름이면) 한국어 기록
  const ver = "Version 1.000";
  const recs = [];
  const addName = (lang, id, str) => recs.push({ lang, id, data: utf16be(str) });
  [[1, asciiName], [2, "Regular"], [3, `${psName}-${new Date().toISOString().slice(0, 10)}`], [4, asciiName], [5, ver], [6, psName + "-Regular"]].forEach(([id, s]) => addName(0x0409, id, s));
  if (asciiName !== name) [[1, name], [2, "Regular"], [4, name]].forEach(([id, s]) => addName(0x0412, id, s));
  // 만든 도구 표시: 제조사(8)와 설명(10). 글씨 모양은 쓴 사람의 것이므로 저작권 칸(0)에는 도구 이름을 넣지 않는다
  addName(0x0409, 8, "Jachwi (자취)");
  addName(0x0409, 10, "Handwriting font made with Jachwi (자취) · Made by. 문혁재");
  // 나눔손글씨 붓 영문을 넣었으면 그 저작권과 라이선스(SIL OFL 1.1)를 적는다. 이 글꼴도 OFL을 따라야 한다
  if (set.some((g) => g.fallback) && FALLBACK) {
    addName(0x0409, 0, `Latin letters from Nanum Brush Script: ${FALLBACK.copyright}`);
    addName(0x0409, 13, "Contains glyphs from Nanum Brush Script, licensed under the SIL Open Font License, Version 1.1. This font as a whole is therefore distributed under the SIL Open Font License, Version 1.1.");
    addName(0x0409, 14, "https://openfontlicense.org");
  }
  recs.sort((p, q) => p.lang - q.lang || p.id - q.id);
  const nameB = new Buf().u16(0).u16(recs.length).u16(6 + recs.length * 12);
  let off = 0;
  for (const r of recs) { nameB.u16(3).u16(1).u16(r.lang).u16(r.id).u16(r.data.length).u16(off); off += r.data.length; }
  for (const r of recs) nameB.bytes(r.data);

  // OS/2 (버전 4)
  const codes = map.map(([c]) => c);
  const avg = Math.round(all.reduce((a, g) => a + g.adv, 0) / n);
  const os2 = new Buf().u16(4).i16(avg).u16(400).u16(5).u16(0)
    .i16(650).i16(600).i16(0).i16(75).i16(650).i16(600).i16(0).i16(350).i16(50).i16(300).i16(0)
    .bytes([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    .u32(1).u32((1 << 20) | (1 << 24)).u32(0).u32(0) // 기본 라틴(공백·숫자), 한글 호환 자모(52), 한글 음절(56)
    .tag("NONE").u16(0x0040).u16(Math.min(...codes)).u16(Math.min(0xffff, Math.max(...codes)))
    .i16(ASC).i16(DESC).i16(0).u16(Math.max(ASC, fy1)).u16(Math.max(-DESC, -fy0))
    .u32(1 | (1 << 19)).u32(0).i16(500).i16(700).u16(0).u16(32).u16(0);
  const post = new Buf().u32(0x00030000).u32(0).i16(-100).i16(50).u32(0).u32(0).u32(0).u32(0).u32(0);

  const tables = [["OS/2", os2], ["cmap", cmap], ["glyf", glyf], ["head", head], ["hhea", hhea], ["hmtx", hmtx], ["loca", locaB], ["maxp", maxp], ["name", nameB], ["post", post]];
  const nt = tables.length, srT = 16 * 2 ** Math.floor(Math.log2(nt));
  const font = new Buf().u32(0x00010000).u16(nt).u16(srT).u16(Math.log2(srT / 16)).u16(nt * 16 - srT);
  let offset = 12 + nt * 16;
  const bodies = [];
  for (const [tag, t] of tables) {
    const raw = t.b.slice(), padded = raw.concat(new Array((4 - (raw.length % 4)) % 4).fill(0));
    font.tag(tag).u32(checksum(padded)).u32(offset).u32(raw.length);
    bodies.push(padded); offset += padded.length;
  }
  for (const b of bodies) font.bytes(b);
  const out = new Uint8Array(font.b);
  // head.checkSumAdjustment = 0xB1B0AFBA - 전체 합
  const headOff = 12 + nt * 16 + bodies.slice(0, 3).reduce((a, b) => a + b.length, 0);
  const adj = (0xb1b0afba - checksum(Array.from(out)) + 4294967296) % 4294967296;
  out[headOff + 8] = adj >>> 24; out[headOff + 9] = (adj >>> 16) & 255; out[headOff + 10] = (adj >>> 8) & 255; out[headOff + 11] = adj & 255;
  return out;
}
