// 손글씨 양식 한 장을 SVG로 그린다. 인쇄용 양식(form.html)과
// 글자 모음 화면의 "다시 쓸 종이"가 이 코드를 함께 써서 칸 위치가 늘 같다.
// L: form/layout.json 내용
"use strict";

function sheetEsc(c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] || c; }

// active: 쓸 칸 번호(Set). 없으면 모든 칸. title: 머리글 제목
// 글자 칸 뒤의 빈 칸(L.blank개)은 ""로 둔다: 아무 글자나 다시 쓰는 칸
function sheetCells(L) { return [...L.chars, ...Array(L.blank || 0).fill("")]; }
function sheetSvg(L, pageNo, total, active, title) {
  const per = L.cols * L.rows, chars = sheetCells(L).slice((pageNo - 1) * per, pageNo * per);
  const o = [`<svg class="sheet" viewBox="0 0 ${L.page_w} ${L.page_h}" xmlns="http://www.w3.org/2000/svg">`,
    `<rect width="${L.page_w}" height="${L.page_h}" fill="#fff"/>`];
  // 모서리 표시: 사진에서 종이 위치를 찾는 기준
  const g = L.mark_gap, m = L.mark, fx = L.page_w - g - m, fy = L.page_h - g - m;
  // QR 코드 모서리처럼: 두꺼운 검은 테두리 + 흰 띠 + 가운데 검은 네모.
  // 테두리가 네모 넓이의 70%쯤을 채워 흐린 사진에서도 "속이 찬 검은 네모"로 찾힌다 (cut.js findBlobs, checkQuad)
  const ring = m * 0.22, core = m * 0.36;
  for (const [x, y] of [[g, g], [fx, g], [g, fy], [fx, fy]]) {
    o.push(`<path d="M${x} ${y}h${m}v${m}h${-m}z M${x + ring} ${y + ring}v${m - 2 * ring}h${m - 2 * ring}v${-(m - 2 * ring)}z" fill="#000" fill-rule="evenodd"/>`);
    o.push(`<rect x="${x + (m - core) / 2}" y="${y + (m - core) / 2}" width="${core}" height="${core}" fill="#000"/>`);
  }
  // 머리글은 왼쪽 위 검은 네모에서 떨어뜨린다 (닿으면 사진에서 네모 모양이 무너진다)
  const hx = Math.max(L.grid_x, g + m + 4);
  // 로고(흑백)와 제목. 사진에서 위아래를 가릴 때 이 자리(세로 19~27mm)가 어두운 쪽을 위로 본다 (cut.js titleDarkness)
  let tx = hx;
  if (typeof SHEET_LOGO !== "undefined") {
    const lh = 13, lw = (lh * SHEET_LOGO.w) / SHEET_LOGO.h;
    o.push(`<image href="${SHEET_LOGO.src}" x="${hx}" y="11" width="${lw.toFixed(2)}" height="${lh}"/>`);
    tx = hx + lw + 4;
  }
  o.push(`<text x="${tx}" y="23" font-size="5.5" font-weight="700" fill="#222">${title}</text>`);
  o.push(`<text x="${hx}" y="29.5" font-size="3.4" fill="#555">왼쪽 위 작은 글자를 보고, 칸 안에 평소 글씨체로 써 주세요. 검은 볼펜이나 사인펜이 좋습니다.</text>`);
  // 장 번호는 오른쪽 위 검은 네모의 왼쪽에 둔다 (사진에서 번호를 읽을 때 네모와 섞이지 않게)
  o.push(`<text x="${fx - 3}" y="24" font-size="8" font-weight="700" text-anchor="end" fill="#222">${pageNo} / ${total}</text>`);
  chars.forEach((ch, i) => {
    const r = Math.floor(i / L.cols), c = i % L.cols, x = L.grid_x + c * L.cell, y = L.grid_y + r * L.cell;
    const on = !active || active.has(i + (pageNo - 1) * per);
    o.push(`<g class="cell" data-i="${i}" data-on="${on ? 1 : 0}">`);
    if (on) {
      // 선택 칸(영문)은 점선 테두리
      const opt = ch && L.optional && L.optional.includes(ch);
      if (ch) o.push(`<rect x="${x}" y="${y}" width="${L.cell}" height="${L.cell}" fill="none" stroke="#444" stroke-width="0.3"${opt ? ' stroke-dasharray="1.6 0.9"' : ""}/>`);
      if (!ch) o.push(`<rect x="${x}" y="${y}" width="${L.cell}" height="${L.cell}" fill="none" stroke="#444" stroke-width="0.3"/>`);
      // 가운데를 알려 주는 옅은 점선 십자 (사진에서는 종이 바탕과 함께 지워진다)
      const cx = x + L.cell / 2, cy = y + L.cell / 2, e = 2;
      o.push(`<path class="cross" d="M${cx} ${y + e}V${y + L.cell - e}M${x + e} ${cy}H${x + L.cell - e}" stroke="#d6d6d6" stroke-width="0.25" stroke-dasharray="1 1"/>`);
      // 안내 글자: 인쇄해도 잘 보이게 중간 회색. 사진에서는 왼쪽 위 작은 구역 안에만 있는 잉크로 보고 지운다 (cut.js LABEL_ZONE)
      if (ch) o.push(`<text class="label" x="${x + 1}" y="${y + 3.8}" font-size="3.2" fill="#6f6f6f">${sheetEsc(ch)}</text>`);
      // 특수문자는 이름을 소괄호 안에 옅게 적는다. 칸 윗줄 안에서 끝나도록 길이에 맞춰 글자 크기를 줄인다.
      // 옅은 색이라 사진에서는 글씨로 잡히지 않고, 잡혀도 cut.js가 칸 윗줄의 옅은 잉크로 보고 지운다
      const nm = ch && L.names && L.names[ch];
      if (nm) {
        const room = L.cell - 5, fs = Math.min(2.4, room / ([...nm].length + 1.2));
        o.push(`<text class="name" x="${x + 4.2}" y="${y + 3.5}" font-size="${fs.toFixed(2)}" fill="#ababab">(${sheetEsc(nm)})</text>`);
      }
    } else {
      // 쓰지 않는 칸: 아주 옅은 빗금 (사진에서는 종이 바탕으로 지워진다)
      o.push(`<rect x="${x}" y="${y}" width="${L.cell}" height="${L.cell}" fill="#f4f4f4" stroke="#444" stroke-width="0.3"/>`);
      o.push(`<path d="M${x + 1.5} ${y + L.cell - 1.5}L${x + L.cell - 1.5} ${y + 1.5}" stroke="#e2e2e2" stroke-width="0.3"/>`);
    }
    o.push(`</g>`);
  });
  const shown = active ? chars.filter((_, i) => active.has(i + (pageNo - 1) * per)).length : chars.filter((c) => c).length;
  const blanks = active ? 0 : chars.filter((c) => !c).length;
  const hasOpt = L.optional && chars.some((c, i) => L.optional.includes(c) && (!active || active.has(i + (pageNo - 1) * per)));
  // 마지막 장은 칸이 모자라 표 아래쪽이 비어 있으므로 안내를 표 바로 밑에 둔다
  const rowsUsed = Math.ceil(chars.length / L.cols), footY = L.grid_y + rowsUsed * L.cell + 8;
  o.push(`<text x="${L.page_w / 2}" y="${footY}" font-size="3.2" text-anchor="middle" fill="#777">${active ? `다시 쓸 글자 ${shown}자 · 빗금 칸은 비워 두세요` : `글자 ${shown}자`} · 칸 밖이나 검은 네모에는 쓰지 마세요</text>`);
  let fy2 = footY + 5.5;
  if (hasOpt) { o.push(`<text x="${L.page_w / 2}" y="${fy2}" font-size="3.2" text-anchor="middle" fill="#777">점선 칸(영문)은 쓰지 않아도 됩니다. 비우면 글꼴에 나눔손글씨 붓 영문이 들어갑니다</text>`); fy2 += 5.5; }
  if (blanks) o.push(`<text x="${L.page_w / 2}" y="${fy2}" font-size="3.2" text-anchor="middle" fill="#777">빈 칸 ${blanks}개: 마음에 안 드는 글자를 아무거나 다시 써 보세요. 무슨 글자인지는 사진을 넣을 때 적습니다</text>`);
  o.push("</svg>");
  return o.join("\n");
}

// 인쇄용 문서 전체 (A4, 여백 없음)
function sheetDocument(L, active, title) {
  const per = L.cols * L.rows, pages = Math.ceil(sheetCells(L).length / per);
  const list = [];
  for (let p = 1; p <= pages; p++) {
    if (active && ![...active].some((i) => Math.floor(i / per) === p - 1)) continue;
    list.push(`<section class="page">${sheetSvg(L, p, pages, active, title)}</section>`);
  }
  const font = "'Malgun Gothic','맑은 고딕','Apple SD Gothic Neo','Noto Sans KR','Noto Sans CJK KR',sans-serif";
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>
@page { size: A4; margin: 0; }
body { margin: 0; background: #e9e9e6; font-family: ${font}; }
svg text { font-family: ${font}; }
.guide { max-width: 210mm; margin: 16px auto; padding: 16px 20px; background: #fff; border-radius: 8px; line-height: 1.6; }
.page { width: 210mm; height: 297mm; margin: 0 auto 24px; background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.2); }
.sheet { display: block; width: 100%; height: 100%; }
@media screen and (max-width: 820px) { .guide { margin: 16px; } .page { width: calc(100vw - 32px); height: calc((100vw - 32px) * 297 / 210); } }
@media print { body { background: #fff; } .guide { display: none; } .page { margin: 0; box-shadow: none; break-after: page; } .page:last-child { break-after: auto; } }
</style></head><body>
<div class="guide"><b>${title}</b> (${list.length}장)<br>
Ctrl + P(맥은 Command + P)로 인쇄하세요. 용지 A4, 배율 100%(실제 크기), 여백 없음. 이 안내 상자는 인쇄되지 않습니다.<br>
${L.optional && !active ? `마지막 장은 영문(선택)과 빈 칸입니다. 빈 칸에는 마음에 안 드는 글자를 아무거나 다시 쓸 수 있습니다. 영문도 빈 칸도 필요 없으면 인쇄할 때 쪽 범위에서 빼도 됩니다.<br>` : ""}
${active ? "" : "2~3부 인쇄해 쓰기를 권합니다. 글꼴에는 여러 글씨 중 마음에 드는 것을 고르고, AI는 모두 보고 배웁니다. 4부부터는 AI가 더 나아지는 효과가 거의 없어 더 쓰지 않아도 됩니다.<br>\n"}</div>
${list.join("\n")}
</body></html>`;
}
