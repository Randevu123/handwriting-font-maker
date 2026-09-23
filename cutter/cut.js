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
const INSET = 1.6;                  // 칸 테두리선을 피하려고 안쪽으로 들이는 거리(mm)


// ---------- 사진 읽기 ----------
function toGray(img, maxSide, keepCanvas) {
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 299 + d[j + 1] * 587 + d[j + 2] * 114) / 1000;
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
  for (let y = 18; y <= 27; y += 0.5) for (let x = L.grid_x; x <= L.grid_x + 70; x += 0.5) {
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

function cutCell(page, box, thr) {
  const { x: bx, y: by, s } = box, n = s * s, v = new Uint8Array(n), hist = new Uint32Array(256);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const val = page[(by + y) * PW + bx + x]; v[y * s + x] = val; hist[val]++;
  }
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
    if (cnt >= 6 && !line) for (let t = 0; t < cnt; t++) keep[list[t]] = 1;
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
