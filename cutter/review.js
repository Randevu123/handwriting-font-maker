// 글자 검수: 이상해 보이는 글자를 골라낸다 (5단계 'AI 글자 다듬기'와 3단계 '이상한 글자 찾기').
// 글자 그림을 잉크 덩어리로 나눠 보고 다음을 찾는다.
//  - line   테두리 선: 그림 가장자리에 닿은 길고 가는 선 (칸 테두리가 남은 것)
//  - speck  떨어진 점: 글자 몸통에서 떨어진 아주 작은 잉크 덩어리 (먼지, 볼펜 자국)
//  - smudge 흐린 얼룩: 진한 곳이 없는 옅은 잉크 덩어리 (AI 글자에서 잘 생김)
//  - break  끊긴 획: 두 획 조각의 끝이 같은 방향으로 아주 가깝게 벌어져 있는 곳
//  - thin   너무 가는 획: 같은 글자의 다른 획보다 훨씬 가늘고 긴 획이나 삐져나온 선 (자동으로 지우지 않음)
//  - crowd  뭉친 글자: 잉크가 너무 빽빽해 획끼리 붙은 글자 (AI 글자만)
// 모양이 예쁜지는 판단하지 않는다. 의심되는 후보만 고르고, 사람이 보고 정한다.
"use strict";

// 원래 떨어진 조각이 있는 글자: 떨어진 점으로 보지 않는다
const REVIEW_DOT_OK = new Set([...".,:;!?ij'\"‘’“”%÷=_-"]);
// 자동으로 지울 수 없는 것: 고치기에서 어떻게 손보면 되는지
const REVIEW_TIP = { thin: "고치기에서 펜으로 덧칠해 굵게 하거나, 필요 없는 선이면 지우개로 지우세요.", break: "고치기에서 펜으로 벌어진 곳을 이어 주세요." };
const REVIEW_LABEL = { line: "테두리 선", speck: "떨어진 점", smudge: "흐린 얼룩", break: "끊긴 획", thin: "너무 가는 획", crowd: "뭉친 글자" };

// 잉크가 thr보다 진한 칸을 8방향으로 이어 덩어리로 묶는다
function reviewComponents(a, s, thr) {
  const lab = new Int32Array(s * s).fill(-1), comps = [], stack = new Int32Array(s * s);
  for (let i = 0; i < s * s; i++) {
    if (a[i] <= thr || lab[i] >= 0) continue;
    const id = comps.length, px = [];
    let sp = 0, x0 = s, y0 = s, x1 = -1, y1 = -1, max = 0;
    stack[sp++] = i; lab[i] = id;
    while (sp) {
      const p = stack[--sp], x = p % s, y = (p - x) / s;
      px.push(p); if (a[p] > max) max = a[p];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= s || ny >= s) continue;
        const q = ny * s + nx;
        if (a[q] > thr && lab[q] < 0) { lab[q] = id; stack[sp++] = q; }
      }
    }
    comps.push({ id, px, n: px.length, x0, y0, x1, y1, max });
  }
  return { lab, comps };
}
// 덩어리 가장자리 칸 (이웃 중 다른 칸이 있는 칸)
function reviewEdge(c, lab, s) {
  const out = [];
  for (const p of c.px) {
    const x = p % s, y = (p - x) / s;
    if (x === 0 || y === 0 || x === s - 1 || y === s - 1 || lab[p - 1] !== c.id || lab[p + 1] !== c.id || lab[p - s] !== c.id || lab[p + s] !== c.id) out.push(p);
  }
  return out;
}
// 점 p 둘레(반지름 r)에 있는 덩어리 칸들의 주된 방향과 길쭉한 정도
function reviewDirection(c, lab, s, p, r) {
  const px = p % s, py = (p - px) / s;
  let n = 0, mx = 0, my = 0;
  const pts = [];
  for (let y = Math.max(0, Math.floor(py - r)); y <= Math.min(s - 1, Math.ceil(py + r)); y++)
    for (let x = Math.max(0, Math.floor(px - r)); x <= Math.min(s - 1, Math.ceil(px + r)); x++)
      if (lab[y * s + x] === c.id && (x - px) ** 2 + (y - py) ** 2 <= r * r) { pts.push([x, y]); mx += x; my += y; n++; }
  if (n < 4) return null;
  mx /= n; my /= n;
  let xx = 0, yy = 0, xy = 0;
  for (const [x, y] of pts) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my); }
  const t = (xx + yy) / 2, d = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy), l1 = t + d, l2 = Math.max(t - d, 1e-6);
  const ang = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { ux: Math.cos(ang), uy: Math.sin(ang), elong: l1 / l2 };
}

// 획에 붙은 가는 부분이 양쪽 끝 모두 굵은 획에 이어져 있으면(획 가운데가 잠깐 가늘어진 곳) 정상으로 본다.
// 한쪽만 붙어 삐져나온 선(펜 미끄러짐)만 가는 선으로 본다
function reviewNeck(t, thinA, ink, s, sw) {
  const touch = [];
  for (const p of t.px) {
    const x = p % s, y = (p - x) / s;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy, q = ny * s + nx;
      if (nx >= 0 && ny >= 0 && nx < s && ny < s && ink[q] && !thinA[q]) { touch.push([x, y]); dy = dx = 2; }
    }
  }
  const lim = Math.max(4, sw * 1.5) ** 2;
  for (let i = 0; i < touch.length; i++) for (let j = i + 1; j < touch.length; j++)
    if ((touch[i][0] - touch[j][0]) ** 2 + (touch[i][1] - touch[j][1]) ** 2 > lim) return true;
  return false;
}

// alpha: {a, s}, src: "hand" | "ai". 돌려주는 값: [{type, label, boxes:[{x0,y0,x1,y1}], px:[칸 번호], erasable}]
function inspectGlyph(alpha, ch, src) {
  const { a, s } = alpha, issues = [];
  const sw = Math.max(1.5, strokeWidth(alpha));
  const { lab, comps } = reviewComponents(a, s, 0.35);
  const total = comps.reduce((t, c) => t + c.n, 0);
  if (!total) return issues;
  const big = Math.max(...comps.map((c) => c.n));
  const bad = new Set();
  const box = (c) => ({ x0: c.x0, y0: c.y0, x1: c.x1 + 1, y1: c.y1 + 1 });

  // 테두리 선
  const thin = Math.max(4, s * 0.07);
  for (const c of comps) {
    const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
    const edge = c.x0 <= 1 || c.y0 <= 1 || c.x1 >= s - 2 || c.y1 >= s - 2;
    if (edge && ((w > s * 0.55 && h < thin) || (h > s * 0.55 && w < thin))) {
      issues.push({ type: "line", boxes: [box(c)], px: c.px, erasable: true }); bad.add(c.id);
    }
  }
  // 떨어진 점: 작고, 다른 잉크와 획 굵기보다 멀리 떨어진 덩어리
  // 초성·받침에 ㅊ이나 ㅎ이 있는 한글
  const code = ch.codePointAt(0) - 0xac00;
  const hasTopDot = code >= 0 && code < 11172 && ([14, 18].includes(Math.floor(code / 588)) || [23, 27].includes(code % 28));
  if (!REVIEW_DOT_OK.has(ch) && comps.length > 1) {
    const specks = [];
    for (const c of comps) {
      // 짧은 획(ㅊ 위 꼭지 등)은 길쭉하고, 먼지·얼룩 점은 작고 동글다
      const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
      if (bad.has(c.id) || c.n >= total * 0.02 || c.n >= 1.2 * sw * sw || c.n >= big * 0.25 || Math.max(w, h) > 2.5 * Math.min(w, h)) continue;
      const others = new Uint8Array(s * s);
      for (let i = 0; i < s * s; i++) if (lab[i] >= 0 && lab[i] !== c.id && !bad.has(lab[i])) others[i] = 1;
      const dist = distanceTo(others, s);
      let dmin = Infinity;
      for (const p of c.px) dmin = Math.min(dmin, dist[p]);
      // ㅊ·ㅎ 위의 꼭지 점: 다른 획 바로 위(가로로 겹치고, 획 굵기 3배 안)에 있으면 정상으로 본다
      if (hasTopDot && comps.some((o) => o !== c && !bad.has(o.id) && o.n > c.n * 3 && c.x1 >= o.x0 - sw && c.x0 <= o.x1 + sw && c.y1 < o.y0 + sw && o.y0 - c.y1 < sw * 3)) continue;
      if (dmin > sw * 1.2) { specks.push(c); bad.add(c.id); }
    }
    if (specks.length) issues.push({ type: "speck", boxes: specks.map(box), px: specks.flatMap((c) => c.px), erasable: true, count: specks.length });
  }
  // 너무 가는 획: 이 글자 획 굵기의 절반쯤보다 가늘면서 긴 부분.
  // 굵은 획 안쪽(가장자리에서 r보다 먼 곳)에서 r만큼 다시 넓힌 영역에 들지 않는 잉크 = 가는 부분
  {
    const ink = new Uint8Array(s * s), bg = new Uint8Array(s * s);
    let inkN = 0;
    for (let i = 0; i < s * s; i++) { if (lab[i] >= 0 && !bad.has(lab[i])) { ink[i] = 1; inkN++; } else bg[i] = 1; }
    const r = Math.max(1, sw * 0.25), fromBg = distanceTo(bg, s), core = new Uint8Array(s * s);
    for (let i = 0; i < s * s; i++) if (ink[i] && fromBg[i] > r) core[i] = 1;
    const fromCore = distanceTo(core, s), thinA = new Float32Array(s * s);
    let thinN = 0;
    for (let i = 0; i < s * s; i++) if (ink[i] && fromCore[i] > r + 0.75) { thinA[i] = 1; thinN++; }
    // 글자 전체가 가늘게 쓰였으면 이상한 것이 아니다
    if (thinN && thinN < inkN * 0.5) {
      const minLen = Math.max(10, sw * 4), groups = [];
      for (const t of reviewComponents(thinA, s, 0.5).comps) {
        const w = t.x1 - t.x0 + 1, h = t.y1 - t.y0 + 1;
        if (Math.max(w, h) < minLen || t.n > Math.max(w, h) * r * 2.2) continue; // 짧은 획 끝, 넓게 번진 곳은 빼고
        const whole = [...new Set(t.px.map((p) => lab[p]))].every((id) => comps[id].px.every((p) => thinA[p])); // 따로 떨어진 가는 획
        if (!whole && reviewNeck(t, thinA, ink, s, sw)) continue;
        groups.push(t);
      }
      // 진짜 획일 수 있어 자동으로 지우지 않는다: 고치기에서 펜으로 덧칠하거나 지운다
      if (groups.length) issues.push({ type: "thin", boxes: groups.map(box), px: [], erasable: false, count: groups.length });
    }
  }
  // 흐린 얼룩: 옅은 잉크(0.1 넘음)로 이어진 덩어리 중 진한 곳이 전혀 없는 것
  {
    const weak = reviewComponents(a, s, 0.1).comps.filter((c) => c.max < 0.45 && c.n >= Math.max(12, sw * sw));
    if (weak.length) issues.push({ type: "smudge", boxes: weak.map(box), px: weak.flatMap((c) => c.px), erasable: true, count: weak.length });
  }
  // 끊긴 획: 두 조각의 가장 가까운 곳이 아주 가깝고, 두 조각이 그 자리에서 같은 방향으로 뻗어 있을 때
  {
    const parts = comps.filter((c) => !bad.has(c.id) && c.n >= 1.5 * sw * sw);
    const gapMax = Math.max(3, sw * 1.2), found = [];
    const edges = new Map(parts.map((c) => [c.id, reviewEdge(c, lab, s)]));
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      const A = parts[i], B = parts[j];
      if (A.x0 - B.x1 > gapMax || B.x0 - A.x1 > gapMax || A.y0 - B.y1 > gapMax || B.y0 - A.y1 > gapMax) continue;
      let best = Infinity, bp = -1, bq = -1;
      for (const p of edges.get(A.id)) {
        const px = p % s, py = (p - px) / s;
        for (const q of edges.get(B.id)) {
          const qx = q % s, qy = (q - qx) / s, d = (px - qx) ** 2 + (py - qy) ** 2;
          if (d < best) { best = d; bp = p; bq = q; }
        }
      }
      const d = Math.sqrt(best);
      if (d > gapMax) continue;
      const r = sw * 2.5, da = reviewDirection(A, lab, s, bp, r), db = reviewDirection(B, lab, s, bq, r);
      if (!da || !db || da.elong < 2.5 || db.elong < 2.5) continue;
      const vx = ((bq % s) - (bp % s)) / d, vy = (Math.floor(bq / s) - Math.floor(bp / s)) / d;
      if (Math.abs(da.ux * vx + da.uy * vy) > 0.85 && Math.abs(db.ux * vx + db.uy * vy) > 0.85) {
        const x0 = Math.min(bp % s, bq % s), y0 = Math.min(Math.floor(bp / s), Math.floor(bq / s));
        const x1 = Math.max(bp % s, bq % s), y1 = Math.max(Math.floor(bp / s), Math.floor(bq / s)), m = Math.ceil(sw * 1.5);
        found.push({ x0: Math.max(0, x0 - m), y0: Math.max(0, y0 - m), x1: Math.min(s, x1 + m + 1), y1: Math.min(s, y1 + m + 1) });
      }
    }
    if (found.length) issues.push({ type: "break", boxes: found, px: [], erasable: false, count: found.length });
  }
  // 뭉친 글자 (AI 글자만)
  if (src === "ai") {
    const b = inkBounds(alpha);
    if (b && (b.x1 - b.x0) * (b.y1 - b.y0) > s * s * 0.2 && inkFill(alpha, b) > 0.55) issues.push({ type: "crowd", boxes: [b], px: [], erasable: false });
  }
  for (const it of issues) it.label = REVIEW_LABEL[it.type] + (it.count > 1 ? ` ${it.count}곳` : "");
  return issues;
}

// 표시된 부분 지우기: 덩어리 칸과 그 둘레의 옅은 가장자리까지 지운다
function eraseIssuePixels(alpha, px) {
  const { a, s } = alpha, out = Float32Array.from(a), mark = new Uint8Array(s * s);
  for (const p of px) mark[p] = 1;
  for (const p of px) {
    out[p] = 0;
    const x = p % s, y = (p - x) / s;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= s || ny >= s) continue;
      const q = ny * s + nx;
      if (!mark[q] && a[q] < 0.5) out[q] = 0;
    }
  }
  return { a: out, s };
}
