// 글자 자르기 계산 (2단계). 화면과 저장은 app.js가 맡는다.
"use strict";
const L = /*LAYOUT*/null;
const SAMPLE = "/*SAMPLE*/";
const PX = 6;                       // 편 종이의 해상도: 1mm당 6픽셀
const PW = Math.round(L.page_w * PX), PH = Math.round(L.page_h * PX);
const MAX_SRC = 3000;               // 큰 사진은 긴 변을 이만큼으로 줄여서 처리
const DET = 1000;                   // 모서리 찾기용 작은 사진 크기
const PER_PAGE = L.cols * L.rows;
const PAGES = Math.ceil(L.chars.length / PER_PAGE);
const INSET = 0.9;                  // 칸 테두리선을 피하려고 안쪽으로 들이는 거리(mm)
// 칸 왼쪽 위 안내 글자가 찍힌 구역(칸 안쪽 기준 mm). 이 안에만 있는 잉크 덩어리는 안내 글자로 보고 지운다
const LABEL_ZONE = { w: 5.4, h: 4.6 };
const GLYPH = 160;                  // 잘라 낸 글자 그림 한 변(픽셀). 칸이 작아도 사진 원본에서 이 크기로 뜬다


// ---------- 사진 읽기 ----------
function toGray(img, maxSide, keepCanvas) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const k = Math.min(1, maxSide / Math.max(iw, ih));
  const w = Math.max(1, Math.round(iw * k)), h = Math.max(1, Math.round(ih * k));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 299 + d[j + 1] * 587 + d[j + 2] * 114) / 1000;
  // 아이폰은 그림판(캔버스) 메모리 한도가 작아서, 다 쓴 큰 캔버스는 바로 비워 준다
  if (!keepCanvas) { c.width = 0; c.height = 0; }
  return { g, w, h, canvas: keepCanvas ? c : null };
}

// ---------- 모서리 표시 찾기 ----------
function findBlobs(img) {
  const { g, w, h } = img;
  const W1 = w + 1, I = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; }
  }
  const r = Math.max(8, Math.round(Math.min(w, h) / 12));
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const mean = (I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0]) / ((y1 - y0) * (x1 - x0));
      const v = g[y * w + x];
      if (v < mean * 0.7 && v < mean - 20) dark[y * w + x] = 1;
    }
  }
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), blobs = [];
  const minDim = Math.min(w, h), minA = (minDim * 0.015) ** 2, maxA = (minDim * 0.15) ** 2;
  for (let s = 0; s < w * h; s++) {
    if (!dark[s] || seen[s]) continue;
    let n = 0, sp = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, edge = false;
    stack[sp++] = s; seen[s] = 1;
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p - x) / w;
      n++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      if (x > 0 && dark[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && dark[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && dark[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
      if (y < h - 1 && dark[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, fill = n / (bw * bh), asp = bw / bh;
    if (!edge && n >= minA && n <= maxA && asp > 0.5 && asp < 2 && fill > 0.55) {
      blobs.push({ x: sx / n, y: sy / n, n });
    }
  }
  return blobs;
}

function orderClockwise(pts) {
  const cx = pts.reduce((a, p) => a + p.x, 0) / 4, cy = pts.reduce((a, p) => a + p.y, 0) / 4;
  return pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// 네 점 후보 조합을 넓은 것부터 모두 돌려준다. 진짜인지는 checkQuad에서 확인한다.
function quadCandidates(blobs) {
  const c = blobs.sort((a, b) => b.n - a.n).slice(0, 14), found = [];
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++)
    for (let k = j + 1; k < c.length; k++) for (let m = k + 1; m < c.length; m++) {
      const q = [c[i], c[j], c[k], c[m]];
      const ns = q.map((p) => p.n);
      if (Math.max(...ns) / Math.min(...ns) > 8) continue;
      const o = orderClockwise(q);
      let area = 0, convex = true;
      for (let t = 0; t < 4; t++) {
        const a = o[t], b = o[(t + 1) % 4], d = o[(t + 2) % 4];
        area += a.x * b.y - b.x * a.y;
        if ((b.x - a.x) * (d.y - b.y) - (b.y - a.y) * (d.x - b.x) <= 0) convex = false;
      }
      if (!convex) continue;
      const s1 = dist(o[0], o[1]) + dist(o[2], o[3]), s2 = dist(o[1], o[2]) + dist(o[3], o[0]);
      const ratio = Math.max(s1, s2) / Math.min(s1, s2);
      if (ratio < 1.05 || ratio > 3) continue;
      found.push({ quad: o, area: Math.abs(area) / 2 });
    }
  return found.sort((a, b) => b.area - a.area).slice(0, 40).map((f) => f.quad);
}

// ---------- 원근 보정 ----------
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let k = i; k < n; k++) A[r][k] -= f * A[i][k];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k];
    x[i] = s / A[i][i];
  }
  return x;
}

// 종이 위 위치(mm) -> 사진 위 위치(픽셀)
function homography(from, to) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i], { x: u, y: v } = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  return (X, Y) => {
    const d = h[6] * X + h[7] * Y + 1;
    return [(h[0] * X + h[1] * Y + h[2]) / d, (h[3] * X + h[4] * Y + h[5]) / d];
  };
}

function markerCentersMm() {
  const a = L.mark_gap + L.mark / 2;
  return [{ x: a, y: a }, { x: L.page_w - a, y: a }, { x: L.page_w - a, y: L.page_h - a }, { x: a, y: L.page_h - a }];
}

function mapFor(quad, start, img, scale) {
  const to = [0, 1, 2, 3].map((t) => { const p = quad[(start + t) % 4]; return { x: p.x * scale, y: p.y * scale }; });
  return homography(markerCentersMm(), to);
}

function sample(img, x, y) {
  const { g, w, h } = img;
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return 255;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
}

// 제목 글씨가 있는 쪽이 위: 두 방향 중 제목 자리가 더 어두운 쪽을 고른다
function titleDarkness(map, img) {
  let sum = 0, n = 0;
  const hx = Math.max(L.grid_x, L.mark_gap + L.mark + 4); // sheet.js의 머리글 자리
  for (let y = 19; y <= 27; y += 0.5) for (let x = hx; x <= hx + 60; x += 0.5) {
    const [u, v] = map(x, y); sum += sample(img, u, v); n++;
  }
  let paper = 0, m = 0;
  for (let y = 18; y <= 27; y += 1) for (let x = 110; x <= 160; x += 1) { const [u, v] = map(x, y); paper += sample(img, u, v); m++; }
  return paper / m - sum / n;
}

function chooseStart(quad, det) {
  const s1 = dist(quad[0], quad[1]) + dist(quad[2], quad[3]);
  const s2 = dist(quad[1], quad[2]) + dist(quad[3], quad[0]);
  const a = s1 <= s2 ? 0 : 1, b = a + 2;
  return titleDarkness(mapFor(quad, a, det, 1), det) >= titleDarkness(mapFor(quad, b, det, 1), det) ? a : b;
}

// 고른 네 점이 진짜 모서리 표시인지 확인한다:
// 네 곳 모두 "검은 네모 + 둘레는 흰 종이"이고, 칸 테두리선이 제자리에 보여야 한다.
function checkQuad(quad, start, det) {
  const map = mapFor(quad, start, det, 1);
  const at = (x, y) => { const [u, v] = map(x, y); return sample(det, u, v); };
  const avg = (pts) => pts.reduce((a, [x, y]) => a + at(x, y), 0) / pts.length;
  for (const c of markerCentersMm()) {
    const inside = [], ring = [];
    for (let d = -3; d <= 3; d += 1.5) for (let e = -3; e <= 3; e += 1.5) inside.push([c.x + d, c.y + e]);
    for (let d = -8; d <= 8; d += 2) ring.push([c.x + d, c.y - 8], [c.x + d, c.y + 8], [c.x - 8, c.y + d], [c.x + 8, c.y + d]);
    if (avg(inside) > avg(ring) * 0.55) return false;
  }
  const lineAt = (x) => { const p = []; for (let y = L.grid_y + 4; y < L.grid_y + L.rows * L.cell - 4; y += 2) p.push([x, y]); return avg(p); };
  const edges = [L.grid_x, L.grid_x + L.cols * L.cell];
  for (const x0 of edges) {
    let best = 255;
    for (let d = -2; d <= 2; d += 0.25) best = Math.min(best, lineAt(x0 + d));
    const paper = (lineAt(x0 + (x0 === edges[0] ? 5 : -5)) + lineAt(x0 + (x0 === edges[0] ? -5 : 5))) / 2;
    if (paper - best < 6) return false;
  }
  return true;
}

function warp(src, map) {
  const out = new Uint8ClampedArray(PW * PH);
  for (let v = 0; v < PH; v++) {
    const Y = (v + 0.5) / PX;
    for (let u = 0; u < PW; u++) {
      const [x, y] = map((u + 0.5) / PX, Y);
      out[v * PW + u] = sample(src, x, y);
    }
  }
  return out;
}

// ---------- 칸 자르기와 배경 지우기 ----------
function cellBox(i) {
  const r = Math.floor(i / L.cols), c = i % L.cols;
  const x = Math.round((L.grid_x + c * L.cell + INSET) * PX);
  const y = Math.round((L.grid_y + r * L.cell + INSET) * PX);
  return { x, y, s: Math.round((L.cell - 2 * INSET) * PX) };
}

// 칸 하나를 사진 원본에서 GLYPH×GLYPH 크기로 떠 온다 (map: 종이 mm → 사진 픽셀)
function sampleCell(src, map, i) {
  const r = Math.floor(i / L.cols), c = i % L.cols, s = GLYPH, inner = L.cell - 2 * INSET;
  const x0 = L.grid_x + c * L.cell + INSET, y0 = L.grid_y + r * L.cell + INSET, v = new Uint8Array(s * s);
  for (let y = 0; y < s; y++) {
    const ym = y0 + ((y + 0.5) / s) * inner;
    for (let x = 0; x < s; x++) { const [u, w] = map(x0 + ((x + 0.5) / s) * inner, ym); v[y * s + x] = sample(src, u, w); }
  }
  return v;
}

// 떠 온 칸에서 종이 바탕과 회색 안내 글자를 지우고 글씨만 남긴다
function cutRaw(v, thr) {
  const s = GLYPH, n = s * s, hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[v[i]]++;
  let acc = 0, paper = 255;
  for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= n * 0.9) { paper = Math.max(t, 60); break; } }
  const hi = paper * thr, lo = paper * (thr - 0.25), a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.min(1, Math.max(0, (hi - v[i]) / (hi - lo)));

  // 먼지 같은 작은 점과, 칸 가장자리에 걸린 테두리선 조각은 지운다
  const keep = new Uint8Array(n), seen = new Uint8Array(n), stack = new Int32Array(n), list = new Int32Array(n);
  for (let s0 = 0; s0 < n; s0++) {
    if (a[s0] <= 0.3 || seen[s0]) continue;
    let sp = 0, cnt = 0, x0 = s, y0 = s, x1 = 0, y1 = 0, edge = false;
    stack[sp++] = s0; seen[s0] = 1;
    while (sp) {
      const p = stack[--sp], x = p % s, y = (p - x) / s;
      list[cnt++] = p;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === s - 1 || y === s - 1) edge = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= s || ny >= s) continue;
        const q = ny * s + nx;
        if (a[q] > 0.3 && !seen[q]) { seen[q] = 1; stack[sp++] = q; }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const line = edge && ((bw > s * 0.6 && bh < s * 0.08) || (bh > s * 0.6 && bw < s * 0.08));
    // 왼쪽 위 안내 글자 구역 안에만 있는 덩어리 (칸 안쪽 0부터 INSET만큼 들어와 잘랐으므로 그만큼 뺀다)
    const pxmm = s / (L.cell - 2 * INSET);
    const label = x1 < (LABEL_ZONE.w - INSET) * pxmm && y1 < (LABEL_ZONE.h - INSET) * pxmm;
    if (cnt >= 6 && !line && !label) for (let t = 0; t < cnt; t++) keep[list[t]] = 1;
  }
  let ink = 0;
  for (let i = 0; i < n; i++) {
    if (keep[i]) { ink += a[i]; continue; }
    if (a[i] === 0) continue;
    const x = i % s, y = (i - x) / s;
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < s && ny < s && keep[ny * s + nx]) { near = true; break; }
    }
    if (near && a[i] <= 0.3) ink += a[i]; else a[i] = 0;
  }
  return { a, s, empty: ink < n * 0.0015 };
}

function glyphCanvas(cell) {
  const c = document.createElement("canvas");
  c.width = c.height = cell.s;
  const ctx = c.getContext("2d"), im = ctx.createImageData(cell.s, cell.s);
  for (let i = 0; i < cell.a.length; i++) {
    im.data[i * 4] = 22; im.data[i * 4 + 1] = 24; im.data[i * 4 + 2] = 26; im.data[i * 4 + 3] = cell.a[i] * 255;
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

// ---------- 장 번호 읽기 ----------
// 종이 오른쪽 위 "3 / 9"의 앞 숫자를 읽는다. 인쇄한 글꼴을 모르므로
// 여러 글꼴로 그린 숫자 본보기와 모양을 비교해 가장 닮은 것을 고른다.
const DIGIT_W = 12, DIGIT_H = 18;
let digitTemplates = null;
function normDigit(get, w, h, box) {
  // 글자 테두리 상자를 DIGIT_W x DIGIT_H 격자로 줄여 칸마다 잉크 비율을 구한다
  const out = new Float32Array(DIGIT_W * DIGIT_H);
  const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1;
  // 가는 '1'이 옆으로 늘어나지 않도록 가로세로 비율을 지킨 정사각형 틀 안 가운데에 둔다
  const side = Math.max(bw, bh * DIGIT_W / DIGIT_H);
  const ox = box.x0 + bw / 2 - side / 2, sy = bh / DIGIT_H, sx = side / DIGIT_W;
  for (let j = 0; j < DIGIT_H; j++) for (let i = 0; i < DIGIT_W; i++) {
    let s = 0, n = 0;
    for (let y = box.y0 + j * sy; y < box.y0 + (j + 1) * sy; y += 0.5) for (let x = ox + i * sx; x < ox + (i + 1) * sx; x += 0.5) {
      const xi = Math.floor(x), yi = Math.floor(y);
      if (xi >= 0 && yi >= 0 && xi < w && yi < h) s += get(xi, yi);
      n++;
    }
    out[j * DIGIT_W + i] = n ? s / n : 0;
  }
  return out;
}
function inkBox(get, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (get(x, y) > 0.5) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}
function buildDigitTemplates() {
  const fonts = ["'Malgun Gothic','Apple SD Gothic Neo','Noto Sans KR',sans-serif", "sans-serif", "Arial,Helvetica,sans-serif", "serif", "monospace"];
  const c = document.createElement("canvas"); c.width = c.height = 120;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const list = [];
  for (const f of fonts) for (const wgt of ["700", "400"]) for (let d = 1; d <= 9; d++) {
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 120, 120);
    ctx.fillStyle = "#000"; ctx.font = `${wgt} 90px ${f}`; ctx.textBaseline = "alphabetic";
    ctx.fillText(String(d), 20, 100);
    const px = ctx.getImageData(0, 0, 120, 120).data;
    const get = (x, y) => (px[(y * 120 + x) * 4] < 128 ? 1 : 0);
    const box = inkBox(get, 120, 120);
    if (box) list.push({ d, v: normDigit(get, 120, 120, box) });
  }
  return list;
}
function matchDigit(v) {
  if (!digitTemplates) digitTemplates = buildDigitTemplates();
  const best = new Map();
  for (const t of digitTemplates) {
    let diff = 0;
    for (let i = 0; i < v.length; i++) diff += Math.abs(v[i] - t.v[i]);
    const score = 1 - diff / v.length;
    if (!best.has(t.d) || score > best.get(t.d)) best.set(t.d, score);
  }
  const ranked = [...best].sort((a, b) => b[1] - a[1]);
  return { d: ranked[0][0], score: ranked[0][1], margin: ranked[0][1] - ranked[1][1], ranked };
}

// 마지막 장은 칸이 모자라서 표의 맨 아래 가로줄이 없다. 이 줄이 있는지로 마지막 장인지 가린다
const LAST_COUNT = L.chars.length - (Math.ceil(L.chars.length / (L.cols * L.rows)) - 1) * L.cols * L.rows;
function hasBottomRule(page) {
  const yLine = L.grid_y + L.rows * L.cell, x0 = L.grid_x + 4, x1 = L.grid_x + L.cols * L.cell - 4;
  const rowMean = (ymm) => {
    const y = Math.round(ymm * PX); let s = 0, n = 0;
    for (let x = Math.round(x0 * PX); x < Math.round(x1 * PX); x++) { s += page[y * PW + x]; n++; }
    return s / n;
  };
  let line = 255;
  for (let d = -1.5; d <= 1.5; d += 1 / PX) line = Math.min(line, rowMean(yLine + d));
  const paper = (rowMean(yLine - 4) + rowMean(yLine + 4)) / 2;
  return paper - line > 12;
}
function readPageNo(page) {
  if (PAGES === 1) return { page: 1, sure: true }; // 한 장짜리 양식은 읽을 필요가 없다
  // 장 번호는 오른쪽 위 검은 네모 바로 왼쪽에 찍혀 있다 (sheet.js와 같은 자리)
  const right = L.page_w - L.mark_gap - L.mark - 3;
  const X0 = Math.round((right - 40) * PX), X1 = Math.round((right + 1.5) * PX), Y0 = Math.round(14 * PX), Y1 = Math.round(28 * PX);
  const w = X1 - X0, h = Y1 - Y0, hist = new Uint32Array(256);
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) hist[page[y * PW + x]]++;
  let acc = 0, paper = 255;
  for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= w * h * 0.7) { paper = t; break; } }
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dark[y * w + x] = page[(y + Y0) * PW + x + X0] < paper * 0.6 ? 1 : 0;
  // 세로로 이어진 잉크 덩어리(열 단위)로 글자를 나눈다: 숫자, '/', 숫자
  const colInk = new Uint16Array(w);
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) colInk[x] += dark[y * w + x];
  const parts = [];
  for (let x = 0; x < w; ) {
    if (!colInk[x]) { x++; continue; }
    let e = x; while (e < w && colInk[e]) e++;
    parts.push({ x0: x, x1: e - 1 }); x = e;
  }
  const glyphs = [];
  for (const p of parts) {
    let y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = p.x0; x <= p.x1; x++) if (dark[y * w + x]) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (y1 - y0 + 1 >= 3 * PX) glyphs.push({ x0: p.x0, x1: p.x1, y0, y1 });
  }
  if (glyphs.length < 3) return null;
  const get = (x, y) => dark[y * w + x];
  const first = matchDigit(normDigit(get, w, h, glyphs[0]));
  const last = matchDigit(normDigit(get, w, h, glyphs[glyphs.length - 1]));
  // 마지막 장인지는 표 모양으로 확실히 안다
  const partialLast = LAST_COUNT < L.cols * L.rows;
  if (partialLast && !hasBottomRule(page)) return { page: PAGES, sure: true };
  // 마지막 장이 아니라면, 마지막 장 번호로 읽힌 것은 두 번째 후보로 바꾼다
  const cands = first.ranked.filter(([d]) => d <= PAGES && !(partialLast && d === PAGES));
  if (!cands.length) return null;
  const pick = cands[0][0], margin = cands[0][1] - (cands[1] ? cands[1][1] : 0);
  // 뒤 숫자(전체 장 수)가 맞게 읽혀야 앞 숫자도 믿는다
  const sure = last.d === PAGES && pick === first.d && margin > 0.02;
  return { page: pick, sure };
}

// 잘린 글자를 PNG 그림 글자로 바꾸고 캔버스는 바로 비운다 (메모리 절약)
function glyphPng(cell) {
  const c = glyphCanvas(cell), url = c.toDataURL("image/png");
  c.width = 0; c.height = 0;
  return url;
}
