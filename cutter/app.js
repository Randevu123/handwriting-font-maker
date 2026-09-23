// 화면과 저장 (2단계 + 3단계). 자르기 계산은 cut.js에 있다.
"use strict";
const $ = (id) => document.getElementById(id);
const CHARS = [...L.chars];
const st = { src: null, det: null, quad: null, start: 0, warped: null, isSample: false, cuts: [], savedCut: false };

// ================= 저장소: 이 브라우저 안의 IndexedDB =================
// glyphs: 잘린 글자 하나하나 {id, char, png(데이터 URL), page, addedAt}
// picks:  글자마다 실제로 쓸 후보 {char, id}
const DB_NAME = "handwriting-font-maker";
let dbp = null;
function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      const g = db.createObjectStore("glyphs", { keyPath: "id", autoIncrement: true });
      g.createIndex("char", "char");
      db.createObjectStore("picks", { keyPath: "char" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function tx(stores, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const out = fn(...[].concat(stores).map((s) => t.objectStore(s)));
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const all = (store) => new Promise((res, rej) => { const r = store.getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// 모음 전체를 읽어 글자별로 묶는다
let col = { byChar: new Map(), picks: new Map() };
async function loadCollection() {
  let glyphs = [], picks = [];
  await tx(["glyphs", "picks"], "readonly", (g, p) => {
    all(g).then((v) => (glyphs = v));
    all(p).then((v) => (picks = v));
  });
  const byChar = new Map();
  for (const gl of glyphs) { if (!byChar.has(gl.char)) byChar.set(gl.char, []); byChar.get(gl.char).push(gl); }
  for (const list of byChar.values()) list.sort((a, b) => a.addedAt - b.addedAt);
  col = { byChar, picks: new Map(picks.map((p) => [p.char, p.id])) };
  return col;
}
function pickedGlyph(ch) {
  const list = col.byChar.get(ch);
  if (!list || !list.length) return null;
  const id = col.picks.get(ch);
  return list.find((g) => g.id === id) || list[0];
}
// 같은 글자 후보가 둘 이상이고, 사용자가 아직 고르지 않은 글자
function needsChoice(ch) {
  const list = col.byChar.get(ch);
  return !!list && list.length > 1 && !col.picks.has(ch);
}

// 새 글자 넣기: 처음 모인 글자는 바로 쓸 글자로 정하고, 이미 있던 글자는 후보로만 더한다
async function addGlyphs(items) {
  const hadBefore = new Set(items.filter((it) => col.byChar.has(it.char)).map((it) => it.char));
  await tx(["glyphs", "picks"], "readwrite", (g, p) => {
    for (const it of items) {
      const r = g.add({ char: it.char, png: it.png, page: it.page, addedAt: it.addedAt || Date.now() });
      if (!hadBefore.has(it.char)) r.onsuccess = () => p.put({ char: it.char, id: r.result });
      else p.delete(it.char); // 후보가 늘었으니 다시 고르게 한다
    }
  });
  await loadCollection();
  return hadBefore.size;
}
async function choose(ch, id) { await tx("picks", "readwrite", (p) => p.put({ char: ch, id })); await loadCollection(); }
async function removeGlyph(ch, id) {
  await tx(["glyphs", "picks"], "readwrite", (g, p) => { g.delete(id); if (col.picks.get(ch) === id) p.delete(ch); });
  await loadCollection();
  const list = col.byChar.get(ch);
  if (list && list.length === 1) await choose(ch, list[0].id);
}

// 브라우저가 공간이 모자랄 때 이 사이트 저장소를 먼저 지우지 않도록 부탁한다
async function askPersist() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; } catch { return false; }
}

// ================= 백업 파일 =================
const BACKUP_FORMAT = "handwriting-font-maker-backup";
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

function buildBackup() {
  const glyphs = [];
  for (const [ch, list] of col.byChar) for (const g of list) glyphs.push({ char: ch, png: g.png, page: g.page, addedAt: g.addedAt, picked: col.picks.get(ch) === g.id });
  return { format: BACKUP_FORMAT, version: 1, createdAt: new Date().toISOString(), totalChars: CHARS.length, glyphs };
}

let downloadsP = null;
function getDownloads() {
  if (!downloadsP) downloadsP = window.claude && window.claude.use ? window.claude.use("downloads").catch(() => null) : Promise.resolve(null);
  return downloadsP;
}
async function saveBackup() {
  const data = JSON.stringify(buildBackup());
  const d = new Date(), pad = (n) => String(n).padStart(2, "0");
  // 한글 파일 이름은 일부 기기에서 "download"로 바뀌어 저장되므로 영문으로 짓는다
  const filename = `handwriting-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
  const count = [...col.byChar.values()].reduce((a, l) => a + l.length, 0);
  if (!count) return backupMsg("아직 모인 글자가 없어서 백업할 것이 없습니다.", "error");
  const downloads = await getDownloads();
  try {
    if (downloads) await downloads.save({ filename, data });
    else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
      a.download = filename; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    try { localStorage.setItem("lastBackup", JSON.stringify({ at: Date.now(), count })); } catch {}
    backupMsg(`"${filename}" 파일로 글자 ${count}개를 저장했습니다. 휴대폰이나 컴퓨터의 안전한 곳에 보관해 주세요.`, "ok");
  } catch (e) {
    const code = e && e.code;
    if (code === "declined") backupMsg("저장을 취소했습니다. 다시 누르면 언제든 저장할 수 있습니다.");
    else if (code === "rate_limited") backupMsg("이미 저장 확인 창이 열려 있습니다. 그 창에서 먼저 골라 주세요.");
    else backupMsg("이 화면에서는 파일을 저장할 수 없습니다. 컴퓨터 브라우저에서 index.html 파일을 열어 백업해 주세요.", "error");
  }
  renderBackupState();
}

async function loadBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { return backupMsg("이 파일은 읽을 수 없습니다. 이 화면에서 만든 백업 파일(.json)을 골라 주세요.", "error"); }
  if (!data || data.format !== BACKUP_FORMAT || !Array.isArray(data.glyphs)) return backupMsg("손글씨 백업 파일이 아닙니다. 이름이 'handwriting-backup-'으로 시작하는 파일을 골라 주세요.", "error");
  const have = new Set();
  for (const [ch, list] of col.byChar) for (const g of list) have.add(ch + ":" + hash(g.png));
  const fresh = data.glyphs.filter((g) => CHARS.includes(g.char) && typeof g.png === "string" && g.png.startsWith("data:image/png") && !have.has(g.char + ":" + hash(g.png)));
  const skipped = data.glyphs.length - fresh.length;
  if (fresh.length) {
    const before = new Set(col.byChar.keys());
    const ids = [];
    await tx(["glyphs", "picks"], "readwrite", (g, p) => {
      for (const it of fresh) {
        const r = g.add({ char: it.char, png: it.png, page: it.page, addedAt: it.addedAt || Date.now() });
        r.onsuccess = () => {
          ids.push(r.result);
          // 후보가 하나뿐이면 그것을, 여럿이면 백업에서 고른 것만 쓴다 (안 고른 글자는 계속 '고를 글자')
          const only = fresh.filter((o) => o.char === it.char).length === 1;
          if (!before.has(it.char) && (it.picked || only)) p.put({ char: it.char, id: r.result });
          else if (before.has(it.char)) p.delete(it.char);
        };
      }
    });
    await loadCollection();
  }
  backupMsg(`백업에서 글자 ${fresh.length}개를 불러왔습니다.${skipped ? ` ${skipped}개는 이미 있던 것과 같아서 건너뛰었습니다.` : ""}`, "ok");
  renderAll();
}

function backupMsg(text, kind) { const m = $("backup-msg"); m.textContent = text; m.dataset.kind = kind || ""; }
function renderBackupState() {
  let last = null;
  try { last = JSON.parse(localStorage.getItem("lastBackup") || "null"); } catch {}
  const count = [...col.byChar.values()].reduce((a, l) => a + l.length, 0);
  const el = $("backup-state");
  if (!count) el.textContent = "아직 모인 글자가 없습니다.";
  else if (!last) el.textContent = `글자 ${count}개가 이 브라우저에만 있습니다. 아직 백업한 적이 없습니다.`;
  else {
    const when = new Date(last.at).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" });
    el.textContent = count > last.count ? `마지막 백업: ${when} (${last.count}개). 그 뒤로 ${count - last.count}개가 더 모였습니다. 다시 백업해 주세요.` : `마지막 백업: ${when} (${last.count}개). 지금까지 모은 글자가 모두 들어 있습니다.`;
  }
  const warn = !!count && (!last || count > last.count);
  $("nudge").hidden = !warn;
}

// ================= 현황 화면 =================
let filter = "all";
function counts() {
  let got = 0, choice = 0;
  for (const ch of CHARS) { if (col.byChar.has(ch)) got++; if (needsChoice(ch)) choice++; }
  return { got, left: CHARS.length - got, choice };
}
function renderStatus() {
  const { got, left, choice } = counts();
  $("n-got").textContent = got;
  $("n-left").textContent = left;
  $("n-choice").textContent = choice;
  $("choice-box").hidden = !choice;
  $("bar").style.width = (got / CHARS.length) * 100 + "%";
  $("bar-label").textContent = `${CHARS.length}자 중 ${got}자 (${Math.floor((got / CHARS.length) * 100)}%)`;
  // 장별 진행: 다음에 어느 장을 찍으면 좋은지 보인다
  const pages = $("pages");
  pages.replaceChildren();
  for (let p = 1; p <= PAGES; p++) {
    const chars = CHARS.slice((p - 1) * PER_PAGE, p * PER_PAGE);
    const n = chars.filter((c) => col.byChar.has(c)).length;
    const li = document.createElement("li");
    li.className = n === chars.length ? "done" : n ? "part" : "";
    li.innerHTML = `<b>${p}장</b><span>${n}/${chars.length}</span>`;
    pages.append(li);
  }
  const grid = $("chars");
  grid.replaceChildren();
  for (const ch of CHARS) {
    const have = col.byChar.get(ch), need = needsChoice(ch);
    if (filter === "got" && !have) continue;
    if (filter === "left" && have) continue;
    if (filter === "choice" && !need) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cell" + (have ? " have" : "") + (need ? " need" : "");
    b.setAttribute("aria-label", have ? `${ch}, 후보 ${have.length}개${need ? ", 고를 것 있음" : ""}` : `${ch}, 아직 없음`);
    if (have) {
      const img = document.createElement("img");
      img.src = pickedGlyph(ch).png; img.alt = "";
      b.append(img);
      if (have.length > 1) { const k = document.createElement("span"); k.className = "count"; k.textContent = have.length; b.append(k); }
      b.addEventListener("click", () => openDetail(ch));
    } else {
      b.disabled = true;
    }
    const nm = document.createElement("span"); nm.className = "nm"; nm.textContent = ch;
    b.append(nm);
    grid.append(b);
  }
  if (!grid.children.length) {
    const p = document.createElement("p"); p.className = "hint";
    p.textContent = filter === "choice" ? "고를 글자가 없습니다." : filter === "got" ? "아직 모인 글자가 없습니다. '사진으로 글자 넣기'에서 시작하세요." : "빠진 글자가 없습니다. 모두 모였습니다!";
    grid.append(p);
  }
}

// 글자 하나의 후보 고르기
let detailChar = null;
function openDetail(ch) {
  detailChar = ch;
  const list = col.byChar.get(ch) || [];
  if (!list.length) { $("detail").hidden = true; return; }
  $("detail-title").textContent = `"${ch}" 후보 ${list.length}개`;
  $("detail-hint").textContent = list.length > 1 ? "쓸 글씨를 하나 골라 주세요. 고르지 않으면 가장 먼저 모인 것을 씁니다." : "이 글자는 후보가 하나입니다.";
  const box = $("detail-list");
  box.replaceChildren();
  const cur = pickedGlyph(ch);
  list.forEach((g, i) => {
    const card = document.createElement("div");
    card.className = "cand" + (g === cur && col.picks.has(ch) ? " chosen" : "");
    const img = document.createElement("img"); img.src = g.png; img.alt = `${ch} 후보 ${i + 1}`;
    const meta = document.createElement("p"); meta.className = "hint";
    meta.textContent = `${new Date(g.addedAt).toLocaleDateString("ko-KR")} · ${g.page || "?"}장에서`;
    const use = document.createElement("button"); use.type = "button"; use.className = "btn small";
    const isChosen = col.picks.get(ch) === g.id;
    use.textContent = isChosen ? "쓰는 중" : "이걸로 쓰기";
    use.disabled = isChosen;
    use.addEventListener("click", async () => { await choose(ch, g.id); renderAll(); openDetail(ch); });
    const del = document.createElement("button"); del.type = "button"; del.className = "btn small quiet";
    del.textContent = "지우기";
    del.addEventListener("click", async () => {
      if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "정말 지울까요? 한 번 더 누르기"; return; }
      await removeGlyph(ch, g.id); renderAll(); openDetail(ch);
    });
    const row = document.createElement("div"); row.className = "row"; row.append(use, del);
    card.append(img, meta, row);
    box.append(card);
  });
  $("detail").hidden = false;
  $("detail").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

// ================= 사진으로 글자 넣기 (2단계 화면) =================
function drawSource() {
  const cv = $("view-src"), det = st.det;
  cv.width = det.w; cv.height = det.h;
  const ctx = cv.getContext("2d");
  ctx.drawImage(det.canvas, 0, 0);
  const q = [0, 1, 2, 3].map((t) => st.quad[(st.start + t) % 4]);
  const lw = Math.max(2, det.w / 300);
  ctx.strokeStyle = "#d23f2c"; ctx.fillStyle = "#d23f2c"; ctx.lineWidth = lw;
  ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.stroke();
  q.forEach((p) => { ctx.beginPath(); ctx.arc(p.x, p.y, lw * 3, 0, Math.PI * 2); ctx.fill(); });
  ctx.font = `bold ${lw * 9}px sans-serif`;
  ctx.fillText("위", (q[0].x + q[1].x) / 2 - lw * 4, (q[0].y + q[1].y) / 2 + lw * 12);
}
function drawPage(count) {
  const cv = $("view-page");
  cv.width = PW; cv.height = PH;
  const ctx = cv.getContext("2d"), im = ctx.createImageData(PW, PH);
  for (let i = 0; i < st.warped.length; i++) {
    const g = st.warped[i]; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = g; im.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  ctx.strokeStyle = "#d23f2c"; ctx.lineWidth = 3;
  for (let i = 0; i < count; i++) { const b = cellBox(i); ctx.strokeRect(b.x, b.y, b.s, b.s); }
}
function renderCuts() {
  const pageNo = +$("page").value, thr = +$("thr").value / 100;
  const chars = CHARS.slice((pageNo - 1) * PER_PAGE, pageNo * PER_PAGE);
  drawPage(chars.length);
  const wrap = $("glyphs");
  wrap.replaceChildren();
  st.cuts = [];
  let filled = 0;
  chars.forEach((ch, i) => {
    const cell = cutCell(st.warped, cellBox(i), thr);
    const item = document.createElement("div");
    item.className = "glyph" + (cell.empty ? " empty" : "");
    const tile = document.createElement("div");
    tile.className = "tile";
    if (cell.empty) tile.textContent = "빈칸";
    else { const c = glyphCanvas(cell); tile.append(c); st.cuts.push({ char: ch, canvas: c }); filled++; }
    const name = document.createElement("div"); name.className = "name"; name.textContent = ch;
    const no = document.createElement("div"); no.className = "no";
    no.textContent = `${pageNo}장 ${Math.floor(i / L.cols) + 1}줄 ${i % L.cols + 1}칸`;
    item.append(tile, name, no);
    wrap.append(item);
  });
  st.savedCut = false;
  $("result-title").textContent = `잘린 글자: ${chars.length}칸 중 ${filled}칸에 글씨가 있습니다`;
  $("result-hint").textContent = "각 글자 아래 이름이 잘린 글씨와 같은지 확인해 주세요. 이름이 모두 한 칸씩 밀려 있으면 위에서 장 번호를 다시 골라 주세요.";
  renderSaveBar();
  document.body.dataset.done = String(filled);
}
function renderSaveBar() {
  const btn = $("save-cuts"), note = $("save-note");
  const n = st.cuts.length;
  if (st.isSample) { btn.disabled = true; btn.textContent = "예시는 모음에 넣을 수 없습니다"; note.textContent = "내 사진을 고르면 이 버튼으로 글자를 모을 수 있습니다."; return; }
  if (st.savedCut) { btn.disabled = true; btn.textContent = "모음에 넣었습니다"; return; }
  const dup = st.cuts.filter((c) => col.byChar.has(c.char)).length;
  btn.disabled = !n;
  btn.textContent = `글자 ${n}개를 모음에 넣기`;
  note.textContent = dup ? `그중 ${dup}개는 이미 모인 글자입니다. 넣으면 후보로 추가되고, '모인 글자'에서 어느 쪽을 쓸지 고를 수 있습니다.` : "넣은 글자는 이 브라우저에 저장되어 껐다 켜도 남아 있습니다.";
}
async function saveCuts() {
  if (st.isSample || st.savedCut || !st.cuts.length) return;
  const page = +$("page").value, now = Date.now();
  const items = st.cuts.map((c) => ({ char: c.char, png: c.canvas.toDataURL("image/png"), page, addedAt: now }));
  $("save-cuts").disabled = true;
  try {
    const dup = await addGlyphs(items);
    st.savedCut = true;
    await askPersist();
    renderAll();
    $("save-note").textContent = `${items.length}개를 넣었습니다.${dup ? ` ${dup}개는 이미 있던 글자라 '고를 글자'에 표시했습니다.` : ""} '모인 글자' 탭에서 확인할 수 있습니다.`;
  } catch {
    $("save-cuts").disabled = false;
    $("save-note").textContent = "이 브라우저에 저장하지 못했습니다. 사생활 보호(시크릿) 모드라면 일반 창에서 열어 주세요.";
  }
}
function setStatus(text, kind) { const s = $("status"); s.textContent = text; s.dataset.kind = kind || ""; }
function redoWarp() {
  const scale = st.src.w / st.det.w;
  st.warped = warp(st.src, mapFor(st.quad, st.start, st.src, scale));
  drawSource();
  renderCuts();
}
async function processBlob(blob, isSample) {
  st.isSample = isSample;
  $("sample-note").hidden = !isSample;
  document.body.dataset.done = "";
  setStatus("사진을 읽는 중입니다…");
  await new Promise((r) => setTimeout(r, 30));
  try {
    const url = URL.createObjectURL(blob);
    const img = new Image(); img.src = url;
    try { await img.decode(); } finally { URL.revokeObjectURL(url); }
    st.src = toGray(img, MAX_SRC, false);
    st.det = toGray(img, DET, true);
  } catch (e) {
    setStatus("사진 파일을 열지 못했습니다. JPG나 PNG 사진을 골라 주세요. 아이폰 사진이면 카메라 설정에서 '높은 호환성'으로 찍어 보세요.", "error");
    document.body.dataset.done = "error";
    return;
  }
  setStatus("모서리 표시를 찾는 중입니다…");
  await new Promise((r) => setTimeout(r, 30));
  const blobs = findBlobs(st.det);
  let quad = null;
  for (const q of blobs.length >= 4 ? quadCandidates(blobs) : []) {
    const start = chooseStart(q, st.det);
    if (checkQuad(q, start, st.det)) { quad = q; st.start = start; break; }
  }
  if (!quad) {
    $("check").hidden = true; $("result").hidden = true;
    setStatus(`네 모서리의 검은 네모를 찾지 못했습니다(찾은 후보 ${blobs.length}개). 네 모서리가 모두 보이게, 그림자 없이 위에서 다시 찍어 주세요.`, "error");
    document.body.dataset.done = "error";
    return;
  }
  st.quad = quad;
  redoWarp();
  $("check").hidden = false; $("result").hidden = false;
  setStatus(isSample ? "예시 사진을 잘랐습니다." : "다 잘랐습니다. 아래에서 확인한 뒤 '모음에 넣기'를 눌러 주세요.", "ok");
}
function dataUrlToBlob(u) {
  const [head, b64] = u.split(","), bin = atob(b64), arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: head.slice(5, head.indexOf(";")) });
}
function runSample() { $("page").value = "1"; processBlob(dataUrlToBlob(SAMPLE), true); }

// ================= 탭과 시작 =================
function showTab(name) {
  for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== name;
  try { localStorage.setItem("tab", name); } catch {}
  if (name === "add" && !st.warped && SAMPLE.startsWith("data:")) runSample();
}
function renderAll() { renderStatus(); renderBackupState(); if (st.warped) renderSaveBar(); if (detailChar) { if (col.byChar.has(detailChar)) openDetail(detailChar); else $("detail").hidden = true; } }

for (let p = 1; p <= PAGES; p++) $("page").append(new Option(`${p}장`, p));
const showThr = () => { $("thr-val").textContent = $("thr").value; };
showThr();
let thrTimer = 0;
$("thr").addEventListener("input", () => { showThr(); clearTimeout(thrTimer); if (st.warped) thrTimer = setTimeout(renderCuts, 120); });
$("page").addEventListener("change", () => { if (st.warped) renderCuts(); });
$("file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) processBlob(f, false); e.target.value = ""; });
$("flip").addEventListener("click", () => { if (st.quad) { st.start = (st.start + 2) % 4; redoWarp(); } });
$("sample").addEventListener("click", runSample);
$("save-cuts").addEventListener("click", saveCuts);
$("backup-save").addEventListener("click", saveBackup);
$("backup-file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) loadBackup(f); e.target.value = ""; });
$("detail-close").addEventListener("click", () => { $("detail").hidden = true; detailChar = null; });
for (const b of document.querySelectorAll("[data-tab]")) b.addEventListener("click", () => showTab(b.dataset.tab));
for (const b of document.querySelectorAll("[data-filter]")) b.addEventListener("click", () => {
  filter = b.dataset.filter;
  for (const o of document.querySelectorAll("[data-filter]")) o.setAttribute("aria-pressed", String(o === b));
  renderStatus();
});
$("go-choice").addEventListener("click", () => document.querySelector('[data-filter="choice"]').click());
$("go-backup").addEventListener("click", () => showTab("backup"));

(async () => {
  try { await loadCollection(); }
  catch { $("store-error").hidden = false; }
  renderStatus(); renderBackupState();
  let tab = null;
  try { tab = localStorage.getItem("tab"); } catch {}
  showTab(tab || (col.byChar.size ? "status" : "add"));
  document.body.dataset.ready = "1";
})();
