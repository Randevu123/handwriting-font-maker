// 화면과 저장 (2~4단계). 자르기 계산은 cut.js, 글꼴 만들기는 font.js에 있다.
"use strict";
const $ = (id) => document.getElementById(id);
const CHARS = [...L.chars];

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
let col = { byChar: new Map(), picks: new Map() }, colVersion = 0;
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
  colVersion++;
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

// ================= 사진으로 글자 넣기: 여러 장을 한 번에 =================
// 사진 한 장 = item {id, name, det, warped, quad, start, page, auto, sure, cuts, error, sample}
let items = [], itemSeq = 0, batchSaved = false;

const THUMB = 240;
function drawSource(it, cv) {
  const det = it.det, k = THUMB / Math.max(det.w, det.h);
  cv.width = Math.round(det.w * k); cv.height = Math.round(det.h * k);
  const ctx = cv.getContext("2d");
  ctx.drawImage(it.thumb, 0, 0, cv.width, cv.height);
  if (!it.quad) return;
  const q = [0, 1, 2, 3].map((t) => it.quad[(it.start + t) % 4]).map((p) => ({ x: p.x * k, y: p.y * k }));
  const lw = 2;
  ctx.strokeStyle = "#d23f2c"; ctx.fillStyle = "#d23f2c"; ctx.lineWidth = lw;
  ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.stroke();
  q.forEach((p) => { ctx.beginPath(); ctx.arc(p.x, p.y, lw * 3, 0, Math.PI * 2); ctx.fill(); });
  ctx.font = "bold 16px sans-serif";
  ctx.fillText("위", (q[0].x + q[1].x) / 2 - 8, (q[0].y + q[1].y) / 2 + 22);
}
function drawPage(it, cv, count) {
  cv.width = PW; cv.height = PH;
  const ctx = cv.getContext("2d"), im = ctx.createImageData(PW, PH);
  for (let i = 0; i < it.warped.length; i++) {
    const g = it.warped[i]; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = g; im.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  ctx.strokeStyle = "#d23f2c"; ctx.lineWidth = 3;
  for (let i = 0; i < count; i++) { const b = cellBox(i); ctx.strokeRect(b.x, b.y, b.s, b.s); }
}

// 사진 한 장의 칸을 자른다 (장 번호나 '글씨 남기는 정도'가 바뀌면 다시 부른다)
function cutItem(it) {
  it.cuts = []; it.empties = [];
  if (!it.warped || !it.page) return;
  const thr = +$("thr").value / 100;
  const chars = CHARS.slice((it.page - 1) * PER_PAGE, it.page * PER_PAGE);
  chars.forEach((ch, i) => {
    const cell = cutCell(it.warped, cellBox(i), thr);
    if (cell.empty) it.empties.push(i); else it.cuts.push({ char: ch, index: i, png: glyphPng(cell) });
  });
}

function renderItem(it) {
  let card = document.getElementById("photo-" + it.id);
  if (!card) {
    card = document.createElement("article");
    card.className = "photo panel";
    card.id = "photo-" + it.id;
    $("photos").append(card);
  }
  card.replaceChildren();
  card.dataset.state = it.error ? "error" : it.warped ? "ok" : "busy";
  card.dataset.page = it.page || "";
  card.dataset.auto = it.auto || "";
  card.dataset.empty = (it.empties || []).join(",");

  const head = document.createElement("div"); head.className = "photo-head";
  const thumb = document.createElement("canvas"); thumb.className = "thumb";
  if (it.thumb) drawSource(it, thumb);
  const info = document.createElement("div"); info.className = "photo-info";
  const title = document.createElement("p"); title.className = "photo-title";
  title.textContent = it.sample ? "예시 사진 (가짜 손글씨)" : `사진 ${it.no}${it.name ? " · " + it.name : ""}`;
  info.append(title);

  if (!it.warped) {
    const p = document.createElement("p");
    p.className = it.error ? "err" : "hint";
    p.textContent = it.error || "처리하는 중입니다…";
    info.append(p);
  } else {
    const row = document.createElement("div"); row.className = "row";
    const lab = document.createElement("label"); lab.className = "page-pick";
    lab.htmlFor = "page-" + it.id;
    lab.textContent = "몇 번째 장:";
    const sel = document.createElement("select"); sel.id = "page-" + it.id;
    if (!it.page) sel.append(new Option("골라 주세요", ""));
    for (let p = 1; p <= PAGES; p++) sel.append(new Option(`${p}장`, p));
    sel.value = it.page || "";
    sel.addEventListener("change", () => { it.page = +sel.value || null; it.manual = true; cutItem(it); renderItem(it); renderBatch(); });
    lab.append(sel);
    const tag = document.createElement("span"); tag.className = "tag";
    if (it.manual) { tag.textContent = "직접 고름"; }
    else if (it.auto && it.sure) { tag.textContent = "자동으로 읽음"; tag.dataset.kind = "ok"; }
    else if (it.auto) { tag.textContent = "자동으로 읽었지만 확실하지 않음, 확인해 주세요"; tag.dataset.kind = "warn"; }
    else { tag.textContent = "장 번호를 읽지 못했습니다. 골라 주세요"; tag.dataset.kind = "warn"; }
    row.append(lab, tag);
    info.append(row);
    if (it.page) {
      const total = Math.min(PER_PAGE, CHARS.length - (it.page - 1) * PER_PAGE);
      const p = document.createElement("p"); p.className = "hint";
      p.textContent = `${total}칸 중 ${it.cuts.length}칸에 글씨가 있습니다.`;
      info.append(p);
    }
    const flip = document.createElement("button"); flip.type = "button"; flip.className = "btn small quiet";
    flip.textContent = "거꾸로 펴졌으면 누르기";
    flip.addEventListener("click", () => { it.start = (it.start + 2) % 4; rewarp(it); cutItem(it); renderItem(it); renderBatch(); });
    info.append(flip);
  }
  head.append(thumb, info);
  card.append(head);

  if (it.warped && it.page) {
    const det = document.createElement("details");
    det.open = items.length === 1;
    const sum = document.createElement("summary"); sum.textContent = "잘린 글자와 편 종이 보기";
    const views = document.createElement("div"); views.className = "photo-body";
    const pageCv = document.createElement("canvas"); pageCv.className = "pageview";
    const chars = CHARS.slice((it.page - 1) * PER_PAGE, it.page * PER_PAGE);
    const grid = document.createElement("div"); grid.className = "glyphs";
    const byIndex = new Map(it.cuts.map((c) => [c.index, c]));
    chars.forEach((ch, i) => {
      const c = byIndex.get(i);
      const item = document.createElement("div"); item.className = "glyph" + (c ? "" : " empty");
      const tile = document.createElement("div"); tile.className = "tile";
      if (c) { const img = new Image(); img.src = c.png; img.alt = ""; tile.append(img); } else tile.textContent = "빈칸";
      const name = document.createElement("div"); name.className = "name"; name.textContent = ch;
      const no = document.createElement("div"); no.className = "no";
      no.textContent = `${Math.floor(i / L.cols) + 1}줄 ${i % L.cols + 1}칸`;
      item.append(tile, name, no); grid.append(item);
    });
    // 편 종이 그림은 펼칠 때만 그린다 (사진이 많으면 느려지지 않게)
    const paint = () => { if (!pageCv.width || pageCv.width === 300) drawPage(it, pageCv, chars.length); };
    det.addEventListener("toggle", () => { if (det.open) paint(); });
    if (det.open) paint();
    const cap = document.createElement("p"); cap.className = "hint";
    cap.textContent = "이름이 모두 한 칸씩 밀려 있으면 위에서 장 번호를 다시 골라 주세요. 빨간 네모 안이 잘라 낸 부분입니다.";
    views.append(cap, grid, pageCv);
    det.append(sum, views);
    card.append(det);
  }
}

function renderBatch() {
  const ready = items.filter((it) => it.warped && it.page && !it.sample);
  const needPage = items.filter((it) => it.warped && !it.page).length;
  const failed = items.filter((it) => it.error).length;
  const glyphs = ready.reduce((a, it) => a + it.cuts.length, 0);
  const btn = $("save-cuts"), note = $("save-note");
  $("save-box").hidden = !items.length;
  const pageCount = new Map();
  for (const it of ready) pageCount.set(it.page, (pageCount.get(it.page) || 0) + 1);
  const twice = [...pageCount].filter(([, n]) => n > 1).map(([p]) => `${p}장`);
  const msgs = [];
  if (items.some((it) => it.sample)) msgs.push("예시 사진은 모음에 넣지 않습니다.");
  if (needPage) msgs.push(`장 번호를 골라야 하는 사진이 ${needPage}장 있습니다. 고르지 않으면 넣지 않습니다.`);
  if (failed) msgs.push(`모서리를 찾지 못한 사진 ${failed}장은 빼고 넣습니다.`);
  if (twice.length) msgs.push(`${twice.join(", ")}이 두 번 이상 있습니다. 같은 글자는 후보로 쌓입니다.`);
  const dup = ready.reduce((a, it) => a + it.cuts.filter((c) => col.byChar.has(c.char)).length, 0);
  if (dup) msgs.push(`이미 모인 글자 ${dup}개는 후보로 추가되고, '모인 글자'에서 어느 쪽을 쓸지 고를 수 있습니다.`);
  if (batchSaved) { btn.disabled = true; btn.textContent = "모음에 넣었습니다"; return; }
  btn.disabled = !glyphs;
  btn.textContent = glyphs ? `사진 ${ready.length}장의 글자 ${glyphs}개를 모음에 넣기` : "넣을 글자가 없습니다";
  note.textContent = msgs.join(" ");
}

async function saveBatch() {
  const ready = items.filter((it) => it.warped && it.page && !it.sample);
  if (batchSaved || !ready.length) return;
  const now = Date.now();
  const list = ready.flatMap((it) => it.cuts.map((c) => ({ char: c.char, png: c.png, page: it.page, addedAt: now })));
  $("save-cuts").disabled = true;
  try {
    const dup = await addGlyphs(list);
    batchSaved = true;
    await askPersist();
    renderAll();
    $("save-note").textContent = `${list.length}개를 넣었습니다.${dup ? ` 그중 ${dup}자는 이미 있던 글자라 '고를 글자'에 표시했습니다.` : ""} '모인 글자' 탭에서 확인할 수 있습니다.`;
    $("save-note").dataset.kind = "ok";
  } catch {
    $("save-cuts").disabled = false;
    $("save-note").textContent = "이 브라우저에 저장하지 못했습니다. 사생활 보호(시크릿) 모드라면 일반 창에서 열어 주세요.";
  }
}

function setStatus(text, kind) { const s = $("status"); s.textContent = text; s.dataset.kind = kind || ""; }
function rewarp(it) { it.warped = warp(it.src, mapFor(it.quad, it.start, it.src, it.src.w / it.det.w)); }

// 사진 파일을 그림으로 연다. 안 되면 다른 방법으로 한 번 더 시도한다
async function openImage(blob) {
  try {
    const url = URL.createObjectURL(blob);
    const img = new Image(); img.src = url;
    try { await img.decode(); } finally { URL.revokeObjectURL(url); }
    if (img.naturalWidth) return img;
  } catch {}
  if (window.createImageBitmap) return await createImageBitmap(blob);
  throw new Error("decode");
}

async function processOne(blob, it) {
  let img;
  try { img = await openImage(blob); }
  catch {
    it.error = "사진 파일을 열지 못했습니다. JPG나 PNG 사진을 골라 주세요. 아이폰 사진이면 설정 > 카메라 > 포맷에서 '높은 호환성'으로 찍어 보세요.";
    return;
  }
  try {
    it.src = toGray(img, MAX_SRC, false);
    it.det = toGray(img, DET, true);
    if (img.close) img.close();
    // 카드에 쓸 작은 그림만 남기고 모서리 찾기용 캔버스는 비운다
    const k = THUMB / Math.max(it.det.w, it.det.h), t = document.createElement("canvas");
    t.width = Math.round(it.det.w * k); t.height = Math.round(it.det.h * k);
    t.getContext("2d").drawImage(it.det.canvas, 0, 0, t.width, t.height);
    it.thumb = t; it.det.canvas.width = 0; it.det.canvas.height = 0; it.det.canvas = null;
    const blobs = findBlobs(it.det);
    for (const q of blobs.length >= 4 ? quadCandidates(blobs) : []) {
      const start = chooseStart(q, it.det);
      if (checkQuad(q, start, it.det)) { it.quad = q; it.start = start; break; }
    }
    if (!it.quad) {
      it.error = `네 모서리의 검은 네모를 찾지 못했습니다(찾은 후보 ${blobs.length}개). 네 모서리가 모두 보이게, 그림자 없이 위에서 다시 찍어 주세요.`;
      it.src = null;
      return;
    }
    rewarp(it);
    let read = readPageNo(it.warped);
    if (!read) { it.start = (it.start + 2) % 4; rewarp(it); read = readPageNo(it.warped); if (!read) { it.start = (it.start + 2) % 4; rewarp(it); } }
    it.src = null; // 원본 크기 사진은 더 쓰지 않으므로 메모리에서 뺀다
    if (read) { it.page = read.page; it.auto = read.page; it.sure = read.sure; }
    cutItem(it);
  } catch (e) {
    // 어떤 단계에서 멈췄는지 알 수 있도록 원인을 짧게 보여 준다
    it.src = null; it.warped = null;
    it.error = `이 사진을 처리하다 멈췄습니다 (${(e && (e.name || e.message)) || "알 수 없는 오류"}). 휴대폰 메모리가 모자랐을 수 있습니다. 사진을 몇 장씩 나눠서 골라 주세요.`;
  }
}

async function processFiles(files, isSample) {
  // 새로 고르면 이전 목록은 비운다 (넣지 않은 사진은 버려짐)
  items = []; batchSaved = false;
  $("photos").replaceChildren();
  $("save-note").dataset.kind = "";
  document.body.dataset.done = "";
  const list = [...files];
  list.forEach((f, i) => items.push({ id: ++itemSeq, no: i + 1, name: isSample ? "" : f.name || "", sample: isSample, start: 0 }));
  items.forEach(renderItem);
  renderBatch();
  for (let i = 0; i < list.length; i++) {
    setStatus(`사진 ${list.length}장 중 ${i + 1}번째를 처리하는 중입니다…`);
    await new Promise((r) => setTimeout(r, 30));
    await processOne(list[i], items[i]);
    renderItem(items[i]);
    renderBatch();
  }
  const ok = items.filter((it) => it.warped).length;
  const pages = items.filter((it) => it.page).map((it) => it.page).sort((a, b) => a - b);
  if (!ok) setStatus("사진에서 양식을 찾지 못했습니다. 아래 안내를 보고 다시 찍어 주세요.", "error");
  else if (isSample) setStatus("예시 사진을 잘랐습니다. 내 사진은 '양식 사진 고르기'로 여러 장을 한 번에 고를 수 있습니다.", "ok");
  else setStatus(`사진 ${list.length}장을 처리했습니다${pages.length ? ` (${pages.map((p) => p + "장").join(", ")})` : ""}. 확인한 뒤 아래 '모음에 넣기'를 눌러 주세요.`, "ok");
  document.body.dataset.done = ok ? String(ok) : "error";
}

function dataUrlToBlob(u) {
  const [head, b64] = u.split(","), bin = atob(b64), arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: head.slice(5, head.indexOf(";")) });
}
function runSample() { processFiles([dataUrlToBlob(SAMPLE)], true); }

// ================= 미리보기와 글꼴 받기 (4단계) =================
// 모인 글자(고른 후보)로 글꼴을 만들어 미리보기에 그대로 쓴다. 받는 파일과 모양이 같다.
const pv = { version: -1, building: null, family: null, chars: new Set(), bytes: null, faceNo: 0 };
async function ensureFont() {
  if (pv.version === colVersion && pv.family) return;
  if (pv.building) return pv.building;
  const want = colVersion;
  pv.building = (async () => {
    const glyphs = CHARS.filter((c) => col.byChar.has(c)).map((c) => ({ char: c, png: pickedGlyph(c).png }));
    if (!glyphs.length) { pv.family = null; pv.chars = new Set(); pv.bytes = null; pv.version = want; return; }
    $("pv-status").textContent = `글꼴을 만드는 중입니다… (${glyphs.length}자)`;
    const set = await buildGlyphSet(glyphs, (i, n) => { $("pv-status").textContent = `글꼴을 만드는 중입니다… (${i}/${n})`; });
    const bytes = buildTTF(set, "Preview");
    const family = `HandPreview${++pv.faceNo}`;
    const face = new FontFace(family, bytes.buffer.slice(0));
    await face.load();
    document.fonts.add(face);
    Object.assign(pv, { family, chars: new Set(set.map((g) => g.ch)), set, version: want });
    $("pv-status").textContent = `글꼴에 들어간 글자: ${set.length}자`;
  })();
  try { await pv.building; }
  catch { $("pv-status").textContent = "글꼴을 만들지 못했습니다. 글자 몇 개를 지우고 다시 해 보시거나, 이 문제를 알려 주세요."; }
  finally { pv.building = null; }
}
function renderPreview() {
  const text = $("pv-text").value, out = $("pv-out");
  out.style.fontSize = $("pv-size").value + "px";
  out.style.fontFamily = pv.family ? `"${pv.family}", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif` : "";
  out.replaceChildren();
  const missing = [];
  let run = "";
  const flush = () => { if (run) { out.append(document.createTextNode(run)); run = ""; } };
  for (const ch of text) {
    if (/\s/.test(ch) || pv.chars.has(ch)) { run += ch; continue; }
    flush();
    const sp = document.createElement("span"); sp.className = "missing"; sp.textContent = ch;
    out.append(sp);
    if (!missing.includes(ch)) missing.push(ch);
  }
  flush();
  $("pv-missing").textContent = missing.length ? `이 문장에서 아직 없는 글자 ${missing.length}자: ${missing.join(" ")}` : text.trim() ? "이 문장의 글자가 모두 모였습니다." : "";
  document.body.dataset.pvMissing = missing.join("");
}
async function refreshPreview() {
  renderPreview();
  await ensureFont();
  renderPreview();
  document.body.dataset.pvReady = String(colVersion);
}
async function downloadFont() {
  const msg = $("pv-dl-msg"), say = (t, k) => { msg.textContent = t; msg.dataset.kind = k || ""; };
  await ensureFont();
  if (!pv.set || !pv.set.length) return say("아직 모인 글자가 없어서 글꼴을 만들 수 없습니다.", "error");
  const name = $("pv-name").value.trim() || "우리 손글씨";
  const bytes = buildTTF(pv.set, name);
  const d = new Date(), pad = (n) => String(n).padStart(2, "0");
  const filename = `handwriting-font-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.ttf`;
  const downloads = await getDownloads();
  try {
    if (downloads) await downloads.save({ filename, data: new Blob([bytes], { type: "font/ttf" }) });
    else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes], { type: "font/ttf" }));
      a.download = filename; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    say(`"${filename}" (${pv.set.length}자, ${Math.round(bytes.length / 1024)}KB)를 저장했습니다. 글꼴 이름은 "${name}"입니다.`, "ok");
  } catch (e) {
    const code = e && e.code;
    if (code === "declined") say("저장을 취소했습니다.");
    else if (code === "rate_limited") say("이미 저장 확인 창이 열려 있습니다. 그 창에서 먼저 골라 주세요.");
    else say("이 화면에서는 파일을 저장할 수 없습니다. 컴퓨터 브라우저에서 index.html 파일을 열어 받아 주세요.", "error");
  }
}

// ================= 탭과 시작 =================
function showTab(name) {
  for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== name;
  try { localStorage.setItem("tab", name); } catch {}
  if (name === "add" && !items.length && SAMPLE.startsWith("data:")) runSample();
  if (name === "preview") refreshPreview();
}
function renderAll() { renderStatus(); renderBackupState(); if (items.length) renderBatch(); if (detailChar) { if (col.byChar.has(detailChar)) openDetail(detailChar); else $("detail").hidden = true; } }

const showThr = () => { $("thr-val").textContent = $("thr").value; };
showThr();
let thrTimer = 0;
$("thr").addEventListener("input", () => {
  showThr(); clearTimeout(thrTimer);
  thrTimer = setTimeout(() => { if (batchSaved) return; items.forEach((it) => { cutItem(it); renderItem(it); }); renderBatch(); }, 150);
});
$("file").addEventListener("change", (e) => {
  const fs = e.target.files;
  if (fs && fs.length) { setStatus(`사진 ${fs.length}장을 받았습니다. 처리를 시작합니다…`); processFiles([...fs], false); }
  else setStatus("고른 사진이 없습니다. 다시 눌러 사진을 골라 주세요.", "error");
  e.target.value = "";
});
$("sample").addEventListener("click", runSample);
const showPvSize = () => { $("pv-size-val").textContent = $("pv-size").value + "px"; };
showPvSize();
$("pv-text").addEventListener("input", renderPreview);
$("pv-size").addEventListener("input", () => { showPvSize(); renderPreview(); });
$("pv-download").addEventListener("click", downloadFont);
$("save-cuts").addEventListener("click", saveBatch);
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
