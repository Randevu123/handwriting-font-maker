// 글자 자르기 계산 (2단계). 화면과 저장은 app.js가 맡는다.
"use strict";
const L = /*LAYOUT*/null;
const SAMPLE = "/*SAMPLE*/";
const PX = 6;                       // 편 종이의 해상도: 1mm당 6픽셀
const PW = Math.round(L.page_w * PX), PH = Math.round(L.page_h * PX);
const MAX_SRC = 3000;               // 큰 사진은 긴 변을 이만큼으로 줄여서 처리
const DET = 1000;                   // 모서리 찾기용 작은 사진 크기
const PER_PAGE = L.cols * L.rows;
// 칸 수: 글자 칸 + 마지막 장의 빈 칸(아무 글자나 다시 쓰는 칸)
const CELLS = L.chars.length + (L.blank || 0);
const PAGES = Math.ceil(CELLS / PER_PAGE);
const INSET = 0.9;                  // 칸 테두리선을 피하려고 안쪽으로 들이는 거리(mm)
// 칸 왼쪽 위 안내 글자가 찍힌 구역(칸 안쪽 기준 mm). 이 안에만 있는 잉크 덩어리는 안내 글자로 보고 지운다
const LABEL_ZONE = { w: 5.4, h: 4.6 };
const GLYPH = 160;                  // 잘라 낸 글자 그림 한 변(픽셀). 칸이 작아도 사진 원본에서 이 크기로 뜬다
// 글씨 크기는 예전과 같게: 칸 안쪽(18 - 2×0.9 = 16.2mm)이 GLYPH 픽셀
const GPX = GLYPH / (L.cell - 2 * INSET);
// 칸 선을 넘어간 획 끝도 살리려고 칸 둘레로 이만큼(mm) 더 떠 온다
const MARGIN = 4.5;
const WIN = Math.round((L.cell + 2 * MARGIN) * GPX);
// 인쇄된 칸 선(0.3mm)과 사진의 어긋남을 감안해 선 둘레로 이만큼(mm)은 선으로 본다
const LINE_BAND = 0.55;
// 종이가 휘어 칸 선·가운데 점선이 선 자리(LINE_BAND)를 벗어나 남는 경우: 이 거리(mm) 안에 있는
// 가늘고(PRINT_THIN mm 이하) 곧게 가로·세로로 뻗은 덩어리는 인쇄된 선으로 보고 지운다
// 인쇄된 선은 펜 잉크보다 옅다: 가장 진한 곳이 종이 밝기의 PRINT_DARK배보다 밝아야 인쇄된 선으로 본다
// (실제 사진: 인쇄된 선 55~108, 펜 획 17~43, 종이 약 200. 펜 획 두께 7~14픽셀, 인쇄된 선 2~4픽셀)
const PRINT_NEAR = 2.5, PRINT_THIN = 0.45, PRINT_DARK = 0.22;
// 특수문자 이름(옅은 회색 #ababab)은 가장 진한 곳도 종이 밝기의 이 배수보다 밝다 (펜 잉크는 0.3 아래)
const NAME_DARK = 0.45;
// 칸 선 맞추기: 종이가 휘면 칸 선이 예상 자리에서 1mm 넘게 벗어난다 (네 모서리로 편 사진은 가운데가 휜 것을 못 편다).
// 예상 자리 둘레 GRID_SEEK mm 안에서 실제 칸 선(떠 온 그림을 가로지르는 어두운 줄)을 찾아 그만큼 칸을 옮긴다
const GRID_SEEK = 2.5, GRID_LINE = 0.6, GRID_DARK = 0.55;
// 긴 획이 칸 선을 넘어 옆 칸 글씨와 이어진 묶음: 묶음 전체로는 이 칸 것이 아니어도,
// 대부분(SALVAGE_IN)이 이 칸 안에 있고 가운데 쪽에 놓인 큰 덩어리는 이 칸 글씨로 살린다
const SALVAGE_IN = 0.7, SALVAGE_BIG = 0.25, SALVAGE_EDGE = 0.22;
// 칸 밖에만 있는 획 조각은 칸 선에서 이만큼(mm) 안에서 끝나야 이 칸 획 끝으로 본다. 더 멀리 뻗은 것은 옆 칸 글씨의 긴 획이 넘어온 것
const OVER_MAX = 2.5;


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
  // 줄마다 덩어리의 왼쪽 끝과 오른쪽 끝 (가운데 구멍까지 채운 넓이를 재려고)
  const rowL = new Int32Array(h).fill(w), rowR = new Int32Array(h).fill(-1);
  for (let s = 0; s < w * h; s++) {
    if (!dark[s] || seen[s]) continue;
    let n = 0, sp = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, edge = false;
    stack[sp++] = s; seen[s] = 1;
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p - x) / w;
      n++; sx += x; sy += y;
      if (x < rowL[y]) rowL[y] = x; if (x > rowR[y]) rowR[y] = x;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      if (x > 0 && dark[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && dark[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && dark[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
      if (y < h - 1 && dark[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, asp = bw / bh;
    // 모서리 표시: 꽉 찬 검은 네모(예전 양식) 또는 QR 코드 모서리(두꺼운 테두리 + 가운데 네모).
    // 구멍까지 채운 모양이 네모에 가깝고(기울어도 상자의 55% 이상), 그 안의 60% 이상이 잉크여야 한다
    let solid = 0;
    for (let y = y0; y <= y1; y++) { if (rowR[y] >= rowL[y]) solid += rowR[y] - rowL[y] + 1; rowL[y] = w; rowR[y] = -1; }
    const shape = solid / (bw * bh), ink = n / solid;
    if (!edge && n >= minA && solid <= maxA * 1.5 && asp > 0.5 && asp < 2 && shape > 0.55 && ink > 0.6) {
      blobs.push({ x: sx / n, y: sy / n, n: solid });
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
  // 비교할 빈 종이: 제목 오른쪽과 장 번호 사이
  for (let y = 18; y <= 27; y += 1) for (let x = 122; x <= 162; x += 1) { const [u, v] = map(x, y); paper += sample(img, u, v); m++; }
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

// 칸 하나와 그 둘레(MARGIN)를 사진 원본에서 WIN×WIN 크기로 떠 온다 (map: 종이 mm → 사진 픽셀)
function sampleCell(src, map, i) {
  const r = Math.floor(i / L.cols), c = i % L.cols, s = WIN;
  const x0 = L.grid_x + c * L.cell - MARGIN, y0 = L.grid_y + r * L.cell - MARGIN, v = new Uint8Array(s * s);
  for (let y = 0; y < s; y++) {
    const ym = y0 + (y + 0.5) / GPX;
    for (let x = 0; x < s; x++) { const [u, w] = map(x0 + (x + 0.5) / GPX, ym); v[y * s + x] = sample(src, u, w); }
  }
  return v;
}

// 떠 온 칸에서 종이 바탕, 칸 선, 회색 안내 글자, 옆 칸 글씨를 지우고
// 이 칸의 글씨만 남겨 GLYPH×GLYPH 그림 한가운데에 둔다 (크기는 그대로)
// 인쇄된 선 조각인가: 칸 선(m0, m1)이나 가운데 점선 근처의 가늘고 곧은 가로·세로 띠 몇 개로 덩어리 거의 전부가 설명되면
// 인쇄된 선으로 본다. 두 선이 만나는 모서리(ㄱ·ㄴ·ㄷ 모양)도 여기서 걸린다.
// 손으로 쓴 획은 이만큼 가늘면서 자로 댄 듯 곧게 칸 선 위에 있기 어렵다 (실제 사진: 휜 종이에서 칸 선이 글자로 잘리던 문제)
function printedLine(list, cnt, W, x0, y0, x1, y1, m0, m1) {
  if (Math.max(x1 - x0, y1 - y0) + 1 < 0.8 * GPX) return false;
  const t = Math.max(3, Math.round(0.7 * GPX)), near = PRINT_NEAR * GPX;
  const guides = [m0, m1, (m0 + m1) / 2];
  const used = new Uint8Array(cnt);
  let covered = 0;
  for (let round = 0; round < 4; round++) {
    // 가로 띠(y 범위)와 세로 띠(x 범위) 중 아직 안 덮인 칸을 가장 많이 덮는 것
    let best = 0, bestAxis = 0, bestLo = 0;
    for (const axis of [0, 1]) {
      const hist = new Map();
      for (let k = 0; k < cnt; k++) if (!used[k]) { const p = list[k], v = axis ? p % W : (p - (p % W)) / W; hist.set(v, (hist.get(v) || 0) + 1); }
      for (const g of guides) for (let lo = Math.floor(g - near - t / 2); lo <= Math.ceil(g + near - t / 2); lo++) {
        let n = 0;
        for (let v = lo; v < lo + t; v++) n += hist.get(v) || 0;
        if (n > best) { best = n; bestAxis = axis; bestLo = lo; }
      }
    }
    if (best < 0.8 * GPX) break; // 띠 하나가 1mm도 안 되면 그만
    let lo = W, hi = -1, got = 0;
    for (let k = 0; k < cnt; k++) {
      if (used[k]) continue;
      const p = list[k], x = p % W, y = (p - x) / W, v = bestAxis ? x : y, along = bestAxis ? y : x;
      if (v >= bestLo && v < bestLo + t) { used[k] = 1; got++; if (along < lo) lo = along; if (along > hi) hi = along; }
    }
    // 띠마다 두께(덮은 칸 ÷ 띠 길이)가 얇아야 한다. 굵은 펜 획은 띠 하나에 다 안 들어가도 한 띠만으로 이미 두껍다
    if (got / (hi - lo + 1) > PRINT_THIN * GPX) return false;
    covered += got;
    if (covered >= 0.93 * cnt) return true;
  }
  return false;
}
// 실제 칸 선 자리: 예상 자리(want) 둘레에서 떠 온 그림을 가로지르며 어두운 칸이 가장 많은 줄. 못 찾으면 null
function gridLineAt(v, W, horiz, want, dark) {
  const seek = Math.round(GRID_SEEK * GPX);
  let best = -1, bestF = 0;
  const frac = [];
  for (let d = -seek; d <= seek; d++) {
    const p = Math.round(want) + d;
    if (p < 0 || p >= W) { frac.push(0); continue; }
    let k = 0;
    for (let q = 0; q < W; q++) if ((horiz ? v[p * W + q] : v[q * W + p]) < dark) k++;
    frac.push(k / W);
    if (k / W > bestF) { bestF = k / W; best = d; }
  }
  if (bestF < GRID_LINE) return null;
  // 선 굵기만큼 이어진 어두운 줄들의 가운데
  let lo = best, hi = best;
  while (lo - 1 >= -seek && frac[lo - 1 + seek] >= bestF * 0.8) lo--;
  while (hi + 1 <= seek && frac[hi + 1 + seek] >= bestF * 0.8) hi++;
  return want + (lo + hi) / 2;
}
// 칸 선이 예상 자리와 어긋난 만큼 (가로 dx, 세로 dy 픽셀)
function gridShift(v, W, paper) {
  const m0 = MARGIN * GPX, m1 = (MARGIN + L.cell) * GPX, dark = paper * GRID_DARK;
  const axis = (horiz) => {
    const a = gridLineAt(v, W, horiz, m0, dark), b = gridLineAt(v, W, horiz, m1, dark);
    if (a != null && b != null && Math.abs((b - a) - (m1 - m0)) <= 0.6 * GPX) return Math.round(((a - m0) + (b - m1)) / 2);
    if (a != null && b != null) return 0; // 두 선 사이가 칸 크기와 다르면 둘 중 하나는 펜 획이다
    return a != null ? Math.round(a - m0) : b != null ? Math.round(b - m1) : 0;
  };
  return [axis(false), axis(true)];
}
function cutRaw(v0, thr) {
  const W = WIN, n = W * W, hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[v0[i]]++;
  let acc = 0, paper = 255;
  for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= n * 0.9) { paper = Math.max(t, 60); break; } }
  // 실제 칸 선에 맞춰 떠 온 그림을 옮긴다 (밖으로 나간 자리는 종이 바탕)
  const [dx, dy] = gridShift(v0, W, paper);
  let v = v0;
  if (dx || dy) {
    v = new Uint8ClampedArray(n).fill(paper);
    for (let y = 0; y < W; y++) { const sy = y + dy; if (sy < 0 || sy >= W) continue; for (let x = 0; x < W; x++) { const sx = x + dx; if (sx >= 0 && sx < W) v[y * W + x] = v0[sy * W + sx]; } }
  }
  const hi = paper * thr, lo = paper * (thr - 0.25), a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.min(1, Math.max(0, (hi - v[i]) / (hi - lo)));

  // 칸 선 자리: 칸 네 변 (떠 온 그림 기준 MARGIN, MARGIN + 칸 한 변)
  const m0 = MARGIN * GPX, m1 = (MARGIN + L.cell) * GPX, band = LINE_BAND * GPX;
  const onV = (x) => Math.abs(x + 0.5 - m0) <= band || Math.abs(x + 0.5 - m1) <= band;
  const inCell = (x, y) => x + 0.5 >= m0 && x + 0.5 <= m1 && y + 0.5 >= m0 && y + 0.5 <= m1;
  const isBand = new Uint8Array(n);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (onV(x) || onV(y)) isBand[y * W + x] = 1;

  // 선 자리를 뺀 잉크를 덩어리로 묶어, 이 칸 것만 남긴다
  const keep = new Uint8Array(n), seen = new Uint8Array(n), stack = new Int32Array(n), list = new Int32Array(n);
  const comp = new Int32Array(n).fill(-1), comps = [];
  const labelW = m0 + LABEL_ZONE.w * GPX, labelH = m0 + LABEL_ZONE.h * GPX;
  for (let s0 = 0; s0 < n; s0++) {
    if (a[s0] <= 0.3 || seen[s0] || isBand[s0]) continue;
    let sp = 0, cnt = 0, inside = 0, x0 = W, y0 = W, x1 = 0, y1 = 0, edge = false, sx = 0, sy = 0;
    stack[sp++] = s0; seen[s0] = 1;
    while (sp) {
      const p = stack[--sp], x = p % W, y = (p - x) / W;
      list[cnt++] = p; sx += x; sy += y;
      if (inCell(x, y)) inside++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === W - 1 || y === W - 1) edge = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= W) continue;
        const q = ny * W + nx;
        if (a[q] > 0.3 && !seen[q] && !isBand[q]) { seen[q] = 1; stack[sp++] = q; }
      }
    }
    // 칸 왼쪽 위 안내 글자 구역 안에만 있는 덩어리
    const label = x0 >= m0 - band && y0 >= m0 - band && x1 < labelW && y1 < labelH;
    const id = comps.length;
    let darkest = 255;
    for (let t = 0; t < cnt; t++) if (v[list[t]] < darkest) darkest = v[list[t]];
    // 칸 윗줄의 옅은 글씨: 특수문자 이름(소괄호 안, sheet.js가 옅은 회색으로 찍음). 펜 잉크는 이보다 훨씬 진하다
    const name = y1 < m0 + LABEL_ZONE.h * GPX && y0 >= m0 - band && x0 >= m0 - band && darkest >= paper * NAME_DARK;
    const pl = cnt >= 6 && !label && !name && darkest >= paper * PRINT_DARK && printedLine(list, cnt, W, x0, y0, x1, y1, m0, m1);
    comps.push({ cnt, inside, edge, cx: sx / cnt, cy: sy / cnt, far: Math.max(m0 - x0, m0 - y0, x1 - m1, y1 - m1), ok: cnt >= 6 && !label && !name && !pl, up: id });
    for (let t = 0; t < cnt; t++) comp[list[t]] = id;
  }
  // 칸 선을 사이에 두고 마주 보는 덩어리는 선에 끊긴 한 획이므로 한 묶음으로 본다
  const root = (i) => { while (comps[i].up !== i) i = comps[i].up = comps[comps[i].up].up; return i; };
  const reach = Math.ceil(band) + 2;
  const idAt = (x, y) => (x >= 0 && y >= 0 && x < W && y < W ? comp[y * W + x] : -1);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    if (!isBand[y * W + x] || a[y * W + x] <= 0.3) continue;
    const pairs = [];
    if (onV(x)) { let l = -1, r = -1; for (let k = 1; k <= reach * 2; k++) { if (l < 0) l = idAt(x - k, y); if (r < 0) r = idAt(x + k, y); } pairs.push([l, r]); }
    if (onV(y)) { let u = -1, b = -1; for (let k = 1; k <= reach * 2; k++) { if (u < 0) u = idAt(x, y - k); if (b < 0) b = idAt(x, y + k); } pairs.push([u, b]); }
    for (const [p, q] of pairs) if (p >= 0 && q >= 0 && comps[p].ok && comps[q].ok) comps[root(p)].up = root(q);
  }
  // 묶음마다: 대부분이 칸 안에 있어야 이 칸 글씨. 떠 온 그림 끝에 닿은 묶음(옆 칸에서 넘어온 것)은 더 엄격하게
  const group = new Map();
  comps.forEach((c, i) => {
    if (!c.ok) return;
    const r = root(i), g = group.get(r) || { cnt: 0, inside: 0, edge: false };
    g.cnt += c.cnt; g.inside += c.inside; g.edge = g.edge || c.edge;
    group.set(r, g);
  });
  // 여러 칸에 걸친 묶음(길게 내려 쓴 획이 아래 칸 글씨와 이어진 것 등)에서는 이 칸 몸통만 살린다:
  // 덩어리 자체가 대부분 칸 안에 있고, 칸 가장자리가 아니라 가운데 쪽에 있고, 이 칸 덩어리 중 큰 편이어야 한다
  // (옆 칸 글씨가 넘어온 조각은 칸 가장자리에 붙어 있다)
  const passes = (i) => { const g = group.get(root(i)); return g.inside / g.cnt >= (g.edge ? 0.8 : 0.5); };
  const own = (c) => c.inside / c.cnt >= SALVAGE_IN;
  const big = Math.max(0, ...comps.filter((c) => c.ok && own(c)).map((c) => c.cnt));
  const edgeIn = SALVAGE_EDGE * (m1 - m0);
  const central = (c) => c.cx > m0 + edgeIn && c.cx < m1 - edgeIn && c.cy > m0 + edgeIn && c.cy < m1 - edgeIn;
  // 칸 밖에만 있으면서 칸 선에서 멀리(OVER_MAX 넘게, 또는 떠 온 그림 끝까지) 뻗은 덩어리: 옆 칸까지 길게 이어진 획.
  // 이 칸 획이 내려간 것이든 옆 칸 획이 넘어온 것이든 옆 칸 글씨와 섞이므로 칸 선에서 끊는다
  // (칸 선을 조금 넘었다가 끝나는 획 끝은 그대로 살린다)
  const runaway = (c) => c.inside <= 0.02 * c.cnt && (c.edge || c.far > OVER_MAX * GPX);
  const mine = comps.map((c, i) => c.ok && ((passes(i) && !runaway(c)) || (own(c) && central(c) && c.cnt >= SALVAGE_BIG * big)));
  for (let i = 0; i < n; i++) if (comp[i] >= 0 && mine[comp[i]]) keep[i] = 1;
  // 칸 선을 가로지르는 획: 선 양쪽에 남긴 잉크가 있으면 선 자리도 이어 준다
  const bandPx = Math.ceil(band) + 1;
  const kept = (x, y) => x >= 0 && y >= 0 && x < W && y < W && keep[y * W + x] && !isBand[y * W + x];
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!isBand[i] || a[i] <= 0.3) continue;
    let bridge = false;
    for (let d = -1; d <= 1 && !bridge; d++) {
      let l = false, r = false, u = false, b = false;
      for (let k = 1; k <= 2 * bandPx; k++) {
        l = l || kept(x - k, y + d); r = r || kept(x + k, y + d);
        u = u || kept(x + d, y - k); b = b || kept(x + d, y + k);
      }
      if ((onV(x) && l && r) || (onV(y) && u && b)) bridge = true;
    }
    if (bridge) keep[i] = 1;
  }
  // 남긴 덩어리 가장자리의 옅은 잉크는 살리고, 나머지는 지운다
  let ink = 0, bx0 = W, by0 = W, bx1 = -1, by1 = -1;
  for (let i = 0; i < n; i++) {
    if (!keep[i]) {
      if (a[i] === 0) continue;
      const x = i % W, y = (i - x) / W;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < W && ny < W && keep[ny * W + nx]) { near = true; break; }
      }
      if (!(near && a[i] <= 0.3)) { a[i] = 0; continue; }
    }
    ink += a[i];
    if (a[i] > 0.1) { const x = i % W, y = (i - x) / W; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
  }
  return placeCentered(a, W, bx0, by0, bx1, by1, ink < GLYPH * GLYPH * 0.0015);
}

// 잉크 상자의 가운데를 GLYPH×GLYPH 그림의 가운데에 둔다. 크기는 그대로, 넘칠 때만 줄인다
function placeCentered(a, W, x0, y0, x1, y1, empty) {
  const s = GLYPH, out = new Float32Array(s * s);
  if (x1 < 0) return { a: out, s, empty: true };
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, room = s - 4;
  const k = Math.min(1, room / bw, room / bh);
  const cx = (x0 + x1 + 1) / 2, cy = (y0 + y1 + 1) / 2;
  if (k === 1) {
    const ox = Math.round(cx - s / 2), oy = Math.round(cy - s / 2);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const sx = x + ox, sy = y + oy;
      if (sx >= 0 && sy >= 0 && sx < W && sy < W) out[y * s + x] = a[sy * W + sx];
    }
  } else {
    // 넘치는 큰 글씨: 칸 하나에 들어가게 줄인다 (여러 원본 픽셀의 평균)
    const step = 1 / k, sub = Math.ceil(step);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      let sum = 0, cnt = 0;
      for (let j = 0; j < sub; j++) for (let i = 0; i < sub; i++) {
        const sx = Math.floor(cx + (x - s / 2) * step + (i + 0.5) * step / sub), sy = Math.floor(cy + (y - s / 2) * step + (j + 0.5) * step / sub);
        if (sx >= 0 && sy >= 0 && sx < W && sy < W) sum += a[sy * W + sx];
        cnt++;
      }
      out[y * s + x] = sum / cnt;
    }
  }
  return { a: out, s, empty };
}

// 이미 모은 글자(투명 바탕 그림)를 가운데로: 잉크 상자의 가운데를 그림 가운데에 맞춘 옮김 칸 수
function centerOffset(alpha, s) {
  let x0 = s, y0 = s, x1 = -1, y1 = -1;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (alpha[y * s + x] > 0.1) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  return [Math.round(s / 2 - (x0 + x1 + 1) / 2), Math.round(s / 2 - (y0 + y1 + 1) / 2)];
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
// (지금 양식은 마지막 장도 빈 칸으로 꽉 차 있어서 번호로만 읽는다)
const LAST_COUNT = CELLS - (PAGES - 1) * PER_PAGE;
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
  const g0 = glyphs[0], gl = glyphs[glyphs.length - 1];
  const v0 = normDigit(get, w, h, g0), vl = normDigit(get, w, h, gl);
  const first = matchDigit(v0), last = matchDigit(vl);
  // 뒤 숫자는 늘 전체 장 수(마지막 장 번호)다. 같은 종이·같은 글꼴로 찍혔으니, 앞 숫자가 뒤 숫자와
  // 모양·폭이 거의 같으면 마지막 장이고, 다르면 마지막 장이 아니다 (실제 사진에서 '1'을 '4'로 읽던 문제)
  let diff = 0;
  for (let i = 0; i < v0.length; i++) diff += Math.abs(v0[i] - vl[i]);
  const wr = (g0.x1 - g0.x0 + 1) / (gl.x1 - gl.x0 + 1);
  if (last.d === PAGES) {
    if (1 - diff / v0.length >= 0.85 && wr > 0.8 && wr < 1.25) return { page: PAGES, sure: true };
    // 인쇄된 '1'은 다른 숫자보다 눈에 띄게 좁다
    if (wr < 0.65 && first.ranked.some(([d]) => d === 1)) return { page: 1, sure: first.ranked.findIndex(([d]) => d === 1) <= 2 };
  }
  // 마지막 장인지는 표 모양으로 확실히 안다
  const partialLast = LAST_COUNT < L.cols * L.rows;
  // (예전 양식은 장 수가 달라 마지막 장이 다르므로, 뒤 숫자(전체 장 수)까지 맞아야 확실하다고 본다)
  if (partialLast && !hasBottomRule(page)) return { page: PAGES, sure: last.d === PAGES };
  // 마지막 장이 아니라면, 마지막 장 번호로 읽힌 것은 두 번째 후보로 바꾼다
  const cands = first.ranked.filter(([d]) => d <= PAGES && !(partialLast && d === PAGES) && !(last.d === PAGES && d === PAGES));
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
