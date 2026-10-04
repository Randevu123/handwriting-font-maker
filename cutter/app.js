// 화면과 저장 (2~4단계). 자르기 계산은 cut.js, 글꼴 만들기는 font.js에 있다.
"use strict";
const $ = (id) => document.getElementById(id);
const CHARS = [...L.chars];
// 영문은 선택: 쓰지 않아도 되고, 비우면 글꼴에 나눔손글씨 붓 영문이 들어간다
const OPTIONAL = new Set(L.optional || "");
const REQUIRED = CHARS.filter((c) => !OPTIONAL.has(c));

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
// byChar: 직접 쓴 글자(후보 목록), ai: AI가 만든 글자(글자마다 하나)
let col = { byChar: new Map(), picks: new Map(), ai: new Map() }, colVersion = 0;
async function loadCollection() {
  let glyphs = [], picks = [];
  await tx(["glyphs", "picks"], "readonly", (g, p) => {
    all(g).then((v) => (glyphs = v));
    all(p).then((v) => (picks = v));
  });
  const byChar = new Map(), ai = new Map();
  for (const gl of glyphs) {
    if (gl.ai) { ai.set(gl.char, gl); continue; }
    if (!byChar.has(gl.char)) byChar.set(gl.char, []);
    byChar.get(gl.char).push(gl);
  }
  for (const list of byChar.values()) list.sort((a, b) => a.addedAt - b.addedAt);
  col = { byChar, picks: new Map(picks.map((p) => [p.char, p.id])), ai };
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

const pngOrNull = (v) => (typeof v === "string" && v.startsWith("data:image/png") ? v : null);
function buildBackup() {
  const glyphs = [];
  for (const [ch, list] of col.byChar) for (const g of list) glyphs.push({ char: ch, png: g.png, page: g.page, addedAt: g.addedAt, picked: col.picks.get(ch) === g.id, ...(g.orig ? { orig: g.orig } : {}), ...(g.centered ? { centered: true } : {}), ...(g.reviewed ? { reviewed: g.reviewed } : {}), ...(g.aiSkip ? { aiSkip: g.aiSkip } : {}) });
  for (const [ch, g] of col.ai) glyphs.push({ char: ch, png: g.png, page: 0, addedAt: g.addedAt, picked: true, ai: true, ...(g.orig ? { orig: g.orig } : {}), ...(g.reviewed ? { reviewed: g.reviewed } : {}) });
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
  // AI가 만든 글자: 한글 완성형이면 받고, 같은 글자의 예전 AI 글자는 바꾼다
  const isHangul = (c) => typeof c === "string" && c.length === 1 && c >= "가" && c <= "힣";
  const aiNew = data.glyphs.filter((g) => g.ai && isHangul(g.char) && typeof g.png === "string" && g.png.startsWith("data:image/png"));
  let aiKept = 0;
  if (aiNew.length) {
    backupMsg(`AI가 만든 글자 ${aiNew.length}자를 넣는 중입니다…`);
    await tx("glyphs", "readwrite", (g) => {
      for (const it of aiNew) {
        const old = col.ai.get(it.char), orig = pngOrNull(it.orig);
        // 손으로 고친 AI 글자는 새로 만든 AI 글자로 덮지 않는다 (고친 것이 담긴 백업이면 그것으로 바꾼다)
        if (old && old.orig && !orig) { aiKept++; continue; }
        if (old) g.delete(old.id);
        g.add({ char: it.char, png: it.png, page: 0, addedAt: it.addedAt || Date.now(), ai: true, ...(orig ? { orig } : {}), ...(typeof it.reviewed === "string" ? { reviewed: it.reviewed } : {}) });
      }
    });
    await loadCollection();
  }
  const have = new Set();
  for (const [ch, list] of col.byChar) for (const g of list) have.add(ch + ":" + hash(g.png));
  const fresh = data.glyphs.filter((g) => !g.ai && CHARS.includes(g.char) && typeof g.png === "string" && g.png.startsWith("data:image/png") && !have.has(g.char + ":" + hash(g.png)));
  const skipped = data.glyphs.length - aiNew.length - fresh.length;
  if (fresh.length) {
    const before = new Set(col.byChar.keys());
    const ids = [];
    await tx(["glyphs", "picks"], "readwrite", (g, p) => {
      for (const it of fresh) {
        const orig = pngOrNull(it.orig);
        const skip = Array.isArray(it.aiSkip) ? it.aiSkip.filter((p) => p === 0 || p === 1 || p === 2) : [];
        const r = g.add({ char: it.char, png: it.png, page: it.page, addedAt: it.addedAt || Date.now(), ...(orig ? { orig, centered: it.centered === true } : {}), ...(typeof it.reviewed === "string" ? { reviewed: it.reviewed } : {}), ...(skip.length ? { aiSkip: skip } : {}) });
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
  backupMsg(`백업에서 글자 ${fresh.length}개를 불러왔습니다.${aiNew.length ? ` AI가 만든 글자 ${aiNew.length - aiKept}자도 넣었습니다.` : ""}${aiKept ? ` 손으로 고친 AI 글자 ${aiKept}자는 고친 그대로 두었습니다.` : ""}${skipped ? ` ${skipped}개는 이미 있던 것과 같아서 건너뛰었습니다.` : ""}`, "ok");
  renderAll();
}

// 초기화: 두 번 눌러야 지운다. 들어 있는 AI 모델(따로 된 저장소)은 그대로 둔다
function resetDisarm() {
  const b = $("reset-all");
  b.dataset.armed = ""; b.textContent = "초기화하기"; $("reset-cancel").hidden = true; $("reset-state").textContent = "";
}
async function resetAll() {
  const b = $("reset-all");
  if (b.dataset.armed !== "1") {
    const count = [...col.byChar.values()].reduce((a, l) => a + l.length, 0);
    let last = null;
    try { last = JSON.parse(localStorage.getItem("lastBackup") || "null"); } catch {}
    b.dataset.armed = "1"; b.textContent = "정말 모두 지울까요? 한 번 더 누르기"; $("reset-cancel").hidden = false;
    $("reset-state").textContent = count && (!last || count > last.count)
      ? `주의: 아직 백업하지 않은 글자가 있습니다 (모은 글자 ${count}개, AI 글자 ${col.ai.size}자). 먼저 백업 파일을 저장하는 것을 권합니다.`
      : `모은 글자 ${count}개와 AI 글자 ${col.ai.size}자를 지웁니다.`;
    return;
  }
  b.disabled = true;
  await tx(["glyphs", "picks"], "readwrite", (g, p) => { g.clear(); p.clear(); });
  pcClose();
  for (const k of ["aiReviewDone", "fontSaved", "rewrite", "lastBackup", "aiT", "avSeen", "avDone"]) { try { localStorage.removeItem(k); } catch {} }
  rv.found = null;
  await loadCollection();
  renderAll();
  resetDisarm(); b.disabled = false;
  backupMsg("초기화했습니다. 처음부터 다시 시작할 수 있습니다.", "ok");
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
  let got = 0, opt = 0, choice = 0;
  for (const ch of CHARS) {
    if (col.byChar.has(ch)) { if (OPTIONAL.has(ch)) opt++; else got++; }
    if (needsChoice(ch)) choice++;
  }
  return { got, left: REQUIRED.length - got, choice, opt };
}
function renderStatus() {
  const { got, left, choice, opt } = counts();
  $("n-got").textContent = got;
  $("n-left").textContent = left;
  $("n-choice").textContent = choice;
  $("choice-box").hidden = !choice;
  $("bar").style.width = (got / REQUIRED.length) * 100 + "%";
  $("bar-label").textContent = `꼭 써야 할 ${REQUIRED.length}자 중 ${got}자 (${Math.floor((got / REQUIRED.length) * 100)}%)` +
    (OPTIONAL.size ? ` · 영문(선택) ${opt}/${OPTIONAL.size}자${opt < OPTIONAL.size ? ", 안 쓴 영문은 나눔손글씨 붓으로 채웁니다" : ""}` : "");
  $("ai-line").hidden = !col.ai.size;
  $("ai-count").textContent = col.ai.size.toLocaleString("ko-KR");
  $("ai-edit").hidden = !col.ai.size;
  const fixed = [...col.ai.values()].filter((g) => g.orig).map((g) => g.char).sort();
  const box = $("ai-fixed");
  box.replaceChildren();
  $("ai-fixed-row").hidden = !fixed.length;
  for (const ch of fixed) {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip rw-chip";
    b.textContent = ch; b.setAttribute("aria-label", `고친 AI 글자 ${ch} 다시 고치기`);
    b.addEventListener("click", () => editAI(ch));
    box.append(b);
  }
  // 장별 진행: 다음에 어느 장을 찍으면 좋은지 보인다
  const pages = $("pages");
  pages.replaceChildren();
  for (let p = 1; p <= PAGES; p++) {
    const chars = CHARS.slice((p - 1) * PER_PAGE, p * PER_PAGE);
    const n = chars.filter((c) => col.byChar.has(c)).length, optPage = chars.every((c) => OPTIONAL.has(c));
    const li = document.createElement("li");
    li.className = n === chars.length ? "done" : n ? "part" : "";
    li.innerHTML = `<b>${p}장${optPage ? " (영문, 선택)" : ""}</b><span>${n}/${chars.length}</span>`;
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
    b.className = "cell" + (have ? " have" : "") + (need ? " need" : "") + (ch === detailChar ? " current" : "");
    b.dataset.ch = ch;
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
    p.textContent = filter === "choice" ? "고를 글자가 없습니다." : filter === "got" ? "아직 모인 글자가 없습니다. '사진 넣기'에서 시작하세요." : "빠진 글자가 없습니다. 모두 모였습니다!";
    grid.append(p);
  }
}

// 글자 하나의 후보 고르기
let detailChar = null;
// ch 다음 순서의 고를 글자 (끝까지 가면 처음부터)
function nextChoice(ch) {
  const i = CHARS.indexOf(ch), n = CHARS.length;
  for (let k = 1; k < n; k++) { const c = CHARS[(i + k) % n]; if (needsChoice(c)) return c; }
  return null;
}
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
    use.addEventListener("click", async () => {
      await choose(ch, g.id); renderAll();
      // 차례로 고르기: 고르면 바로 다음 고를 글자를 연다
      const next = $("detail-auto").checked && nextChoice(ch);
      openDetail(next || ch);
    });
    const del = document.createElement("button"); del.type = "button"; del.className = "btn small quiet";
    del.textContent = "지우기";
    del.addEventListener("click", async () => {
      if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "정말 지울까요? 한 번 더 누르기"; return; }
      await removeGlyph(ch, g.id); renderAll(); openDetail(ch);
    });
    const fix = document.createElement("button"); fix.type = "button"; fix.className = "btn small quiet";
    fix.textContent = "고치기";
    fix.addEventListener("click", () => openEditor(ch, g));
    const row = document.createElement("div"); row.className = "row"; row.append(use, fix, del);
    card.append(img, meta, row);
    box.append(card);
  });
  $("detail-rewrite").textContent = rewriteList().includes(ch) ? "다시 쓸 글자에서 빼기" : "다시 쓸 글자에 담기";
  const left = CHARS.filter(needsChoice).length;
  $("detail-next").hidden = !nextChoice(ch);
  $("detail-left").textContent = left ? `고를 글자 ${left}자 남음 · 숫자 키 1~${Math.min(9, list.length)}로도 고를 수 있습니다` : "고를 글자를 모두 골랐습니다.";
  $("detail").hidden = false;
  syncDrawer();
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
// 장마다 칸의 글자. 빈 칸(아무 글자나 다시 쓰는 칸)은 ""
const pageCells = (p) => [...CHARS, ...Array(L.blank || 0).fill("")].slice((p - 1) * PER_PAGE, p * PER_PAGE);
function cutItem(it) {
  it.cuts = []; it.empties = [];
  if (!it.raw || !it.page) return;
  const thr = +$("thr").value / 100;
  pageCells(it.page).forEach((ch, i) => {
    const cell = cutRaw(it.raw[i], thr);
    if (cell.empty) it.empties.push(i);
    else it.cuts.push({ char: ch || it.blankChars.get(i) || "", blank: !ch, index: i, png: glyphPng(cell) });
  });
}
// 빈 칸에 쓴 글자로 적을 수 있는 것: 양식에 있는 글자
const blankOk = (ch) => !!ch && CHARS.includes(ch);
// 넣을 글자: 사용자가 누르지 않은(빼지 않은) 것만. 빈 칸 글자는 무슨 글자인지 적은 것만
const keptCuts = (it) => it.cuts.filter((c) => !it.excluded.has(c.index) && (!c.blank || blankOk(c.char)));
const unnamedBlanks = (it) => it.cuts.filter((c) => c.blank && !it.excluded.has(c.index) && !blankOk(c.char));
// 빈 칸 글자에 무슨 글자인지 적는 칸 (사진 카드 위에 늘 보인다)
function blankBox(it) {
  const list = it.cuts.filter((c) => c.blank);
  if (!list.length) return null;
  const box = document.createElement("div"); box.className = "blank-box";
  const h = document.createElement("p"); h.className = "label";
  h.textContent = `빈 칸에 쓴 글자 ${list.length}개: 무슨 글자인지 적어 주세요`;
  const hint = document.createElement("p"); hint.className = "hint";
  hint.textContent = "양식에 있는 글자만 넣을 수 있습니다. 적지 않은 글자는 넣지 않습니다. 넣으면 그 글자의 후보로 더해져 '글자 다듬기'에서 고를 수 있습니다.";
  const grid = document.createElement("div"); grid.className = "blank-grid";
  for (const c of list) {
    const item = document.createElement("label"); item.className = "blank-item";
    const img = new Image(); img.src = c.png; img.alt = "";
    const inp = document.createElement("input"); inp.type = "text"; inp.maxLength = 2; inp.value = c.char;
    inp.className = "blank-in"; inp.dataset.index = c.index;
    inp.setAttribute("aria-label", `빈 칸 ${Math.floor(c.index / L.cols) + 1}줄 ${c.index % L.cols + 1}칸의 글자`);
    inp.placeholder = "?";
    const mark = () => { item.dataset.state = !c.char ? "" : blankOk(c.char) ? "ok" : "bad"; item.title = c.char && !blankOk(c.char) ? "양식에 없는 글자입니다" : ""; };
    inp.addEventListener("input", () => {
      c.char = [...inp.value.trim()][0] || "";
      if (c.char) it.blankChars.set(c.index, c.char); else it.blankChars.delete(c.index);
      mark(); renderBatch();
    });
    mark();
    item.append(img, inp); grid.append(item);
  }
  box.append(h, hint, grid);
  return box;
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
  card.dataset.cuts = (it.cuts || []).map((c) => c.index).join(",");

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
      const total = pageCells(it.page).length;
      const p = document.createElement("p"); p.className = "hint";
      p.textContent = `${total}칸 중 ${it.cuts.length}칸에 글씨가 있습니다.${it.excluded.size ? ` 그중 ${it.excluded.size}자는 빼기로 했습니다.` : ""}`;
      info.append(p);
    }
    const flip = document.createElement("button"); flip.type = "button"; flip.className = "btn small quiet";
    flip.textContent = "거꾸로 펴졌으면 누르기";
    flip.addEventListener("click", () => { it.start = (it.start + 2) % 4; rewarp(it); it.excluded.clear(); cutItem(it); renderItem(it); renderBatch(); });
    info.append(flip);
  }
  head.append(thumb, info);
  card.append(head);
  const bb = it.warped && it.page ? blankBox(it) : null;
  if (bb) card.append(bb);

  if (it.warped && it.page) {
    const det = document.createElement("details");
    det.open = items.length === 1;
    const sum = document.createElement("summary"); sum.textContent = "잘린 글자와 편 종이 보기";
    const views = document.createElement("div"); views.className = "photo-body";
    const pageCv = document.createElement("canvas"); pageCv.className = "pageview";
    const chars = pageCells(it.page);
    const grid = document.createElement("div"); grid.className = "glyphs";
    const byIndex = new Map(it.cuts.map((c) => [c.index, c]));
    chars.forEach((ch, i) => {
      const c = byIndex.get(i);
      if (!ch) return; // 빈 칸 글자는 위 '빈 칸에 쓴 글자'에서 따로 보여 준다
      if (!c && it.empties.length > chars.length / 2) return; // 다시 쓰기 종이처럼 빈칸이 많으면 빈칸은 감춘다
      const out = c && it.excluded.has(i);
      const item = document.createElement("div"); item.className = "glyph" + (c ? "" : " empty") + (out ? " out" : "");
      const tile = document.createElement(c ? "button" : "div"); tile.className = "tile";
      if (c) {
        tile.type = "button";
        tile.setAttribute("aria-pressed", String(out));
        tile.setAttribute("aria-label", `${ch}: ${out ? "빼기로 함, 다시 쓸 글자" : "넣기"}`);
        const img = new Image(); img.src = c.png; img.alt = ""; tile.append(img);
        tile.addEventListener("click", () => {
          if (it.excluded.has(i)) it.excluded.delete(i); else it.excluded.add(i);
          renderItem(it); renderBatch();
          const d = document.querySelector(`#photo-${it.id} details`); if (d) d.open = true;
        });
      } else tile.textContent = "빈칸";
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
    cap.textContent = "마음에 안 드는 글자를 누르면 빨간 X가 붙고 모음에 넣지 않습니다. 그 글자는 '다시 쓸 글자'에 들어가서 다시 쓸 종이로 받을 수 있습니다. 다시 누르면 되돌아옵니다.";
    views.append(cap, grid, pageCv);
    det.append(sum, views);
    card.append(det);
  }
}

function renderBatch() {
  const ready = items.filter((it) => it.warped && it.page && !it.sample);
  const needPage = items.filter((it) => it.warped && !it.page).length;
  const failed = items.filter((it) => it.error).length;
  const glyphs = ready.reduce((a, it) => a + keptCuts(it).length, 0);
  const outN = ready.reduce((a, it) => a + it.excluded.size, 0);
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
  // 이번에 넣으면 4부째(이상)가 되는 장: 더 써도 효과가 거의 없다고 알려 준다 (넣는 것은 괜찮다)
  const many = [...pageCount].filter(([p, n]) => pageCopies(p) + n >= COPIES_ENOUGH).map(([p]) => `${p}장`);
  if (many.length && !batchSaved) msgs.push(`${many.join(", ")}은 이번까지 ${COPIES_ENOUGH}부 이상입니다. ${COPIES_ENOUGH}부부터는 AI가 더 나아지는 효과가 거의 없어서, 더 쓰지 않아도 됩니다. (넣는 것은 괜찮아요)`);
  const dup = ready.reduce((a, it) => a + keptCuts(it).filter((c) => col.byChar.has(c.char)).length, 0);
  const unnamed = ready.reduce((a, it) => a + unnamedBlanks(it).length, 0);
  if (unnamed) msgs.push(`빈 칸에 쓴 글자 ${unnamed}개는 무슨 글자인지 아직 적지 않아서 넣지 않습니다.`);
  if (outN) msgs.push(`뺀 글자 ${outN}자는 넣지 않고 '다시 쓸 글자'에 담습니다.`);
  if (dup) msgs.push(`이미 모인 글자 ${dup}개는 후보로 추가되고, '글자 다듬기'에서 어느 쪽을 쓸지 고를 수 있습니다.`);
  if (batchSaved) { btn.disabled = true; btn.textContent = "모음에 넣었습니다"; return; }
  btn.disabled = !glyphs && !outN;
  btn.textContent = glyphs ? `사진 ${ready.length}장의 글자 ${glyphs}개를 모음에 넣기` : outN ? "뺀 글자만 '다시 쓸 글자'에 담기" : "넣을 글자가 없습니다";
  note.textContent = msgs.join(" ");
}

async function saveBatch() {
  const ready = items.filter((it) => it.warped && it.page && !it.sample);
  if (batchSaved || !ready.length) return;
  if (!ready.some((it) => keptCuts(it).length || it.excluded.size)) return;
  const now = Date.now();
  const list = ready.flatMap((it) => keptCuts(it).map((c) => ({ char: c.char, png: c.png, page: it.page, addedAt: now })));
  const outChars = ready.flatMap((it) => it.cuts.filter((c) => it.excluded.has(c.index) && blankOk(c.char)).map((c) => c.char));
  $("save-cuts").disabled = true;
  try {
    const dup = await addGlyphs(list);
    // 새로 넣은 글자는 다시 쓸 목록에서 빼고, 뺀 글자는 목록에 담는다
    setRewrite([...rewriteList().filter((c) => !list.some((g) => g.char === c)), ...outChars]);
    batchSaved = true;
    await askPersist();
    renderAll();
    $("save-note").textContent = `${list.length}개를 넣었습니다.${dup ? ` 그중 ${dup}자는 이미 있던 글자라 '고를 글자'에 표시했습니다.` : ""}${outChars.length ? ` 뺀 ${outChars.length}자는 '다시 쓸 글자'에 담았습니다.` : ""} '글자 다듬기'에서 확인할 수 있습니다.`;
    $("save-note").dataset.kind = "ok";
  } catch {
    $("save-cuts").disabled = false;
    $("save-note").textContent = "이 브라우저에 저장하지 못했습니다. 사생활 보호(시크릿) 모드라면 일반 창에서 열어 주세요.";
  }
}

function setStatus(text, kind) { const s = $("status"); s.textContent = text; s.dataset.kind = kind || ""; }
function rewarp(it) {
  const map = mapFor(it.quad, it.start, it.src, it.src.w / it.det.w);
  it.warped = warp(it.src, map);
  // 칸마다 사진 원본에서 크게 떠 둔다 (작은 칸도 선명하게, '글씨 남기는 정도'를 바꿀 때 다시 쓴다)
  it.raw = [];
  for (let i = 0; i < PER_PAGE; i++) it.raw.push(sampleCell(it.src, map, i));
}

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
    if (read) { it.page = read.page; it.auto = read.page; it.sure = read.sure; }
    cutItem(it);
  } catch (e) {
    // 어떤 단계에서 멈췄는지 알 수 있도록 원인을 짧게 보여 준다
    it.src = null; it.warped = null; it.raw = null;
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
  list.forEach((f, i) => items.push({ id: ++itemSeq, no: i + 1, name: isSample ? "" : f.name || "", sample: isSample, start: 0, excluded: new Set(), blankChars: new Map() }));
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
  else if (isSample) setStatus("예시 사진을 잘랐습니다. 내 사진은 '사진 고르기'를 누르거나 이 창으로 끌어다 놓으면 됩니다.", "ok");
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
const pv = { key: "", building: null, family: null, chars: new Set(), aiChars: new Set(), faceNo: 0 };
// 글자 윤곽선 계산은 오래 걸리므로 글자 그림별로 기억해 둔다
const placedCache = new Map();
// 크기 고르게: 묶음(모음 모양 × 받침)별 보통 크기를 직접 쓴 글자와 AI 글자에서 따로 잰다
let sizeBase = { version: -1, hand: null, ai: null };
async function ensureSizeStats() {
  if (sizeBase.version !== colVersion) {
    const own = CHARS.filter((c) => col.byChar.has(c)).map((c) => ({ char: c, png: pickedGlyph(c).png }));
    const aiAll = [...col.ai.values()], step = Math.max(1, Math.floor(aiAll.length / 600));
    const aiSample = aiAll.filter((_, i) => i % step === 0).map((g) => ({ char: g.char, png: g.png }));
    sizeBase = { version: colVersion, hand: await measureSizes(own), ai: aiSample.length ? await measureSizes(aiSample) : null };
  }
  setSizeStats({ hand: sizeBase.hand, ai: sizeBase.ai, even: +$("pv-size-even").value / 100, prop: $("pv-prop").checked });
}
// 획 굵기 고르게: 직접 쓴 한글의 보통 굵기 × '굵기' 막대 비율 (끄면 0)
let evenBase = { key: "", value: 0 };
async function evenTarget() {
  if (!$("pv-even").checked) return 0;
  const k = colVersion + "|" + $("pv-size-even").value;
  if (evenBase.key !== k) {
    const own = CHARS.filter((c) => col.byChar.has(c)).map((c) => ({ char: c, png: pickedGlyph(c).png }));
    evenBase = { key: k, value: await medianStrokeWidth(own) };
  }
  return Math.round(evenBase.value * (+$("pv-weight").value / 100));
}
// 쓰지 않은 닫는 괄호와 곧은 따옴표는 짝 글자에서 빌린다: ) ] } > 는 ( [ { < 를 좌우로 뒤집고, ' " 는 ’ ” 를 그대로
const MIRROR = [["(", ")"], ["[", "]"], ["{", "}"], ["<", ">"]], BORROW = [["'", "’"], ['"', "”"]];
const flipCache = new Map();
async function flipPng(png) {
  if (flipCache.has(png)) return flipCache.get(png);
  const img = new Image(); img.src = png; await img.decode();
  const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext("2d"); x.translate(c.width, 0); x.scale(-1, 1); x.drawImage(img, 0, 0);
  const out = c.toDataURL("image/png");
  flipCache.set(png, out);
  return out;
}
async function withDerived(list) {
  const by = new Map(list.map((g) => [g.char, g])), extra = [];
  for (const [a, b] of MIRROR) {
    if (by.has(a) && !by.has(b)) extra.push({ char: b, png: await flipPng(by.get(a).png), derived: true });
    else if (by.has(b) && !by.has(a)) extra.push({ char: a, png: await flipPng(by.get(b).png), derived: true });
  }
  for (const [a, b] of BORROW) if (!by.has(a) && by.has(b)) extra.push({ char: a, png: by.get(b).png, derived: true });
  return list.concat(extra);
}
// 영문(선택)을 쓰지 않은 자리는 나눔손글씨 붓 영문으로 채운다
function withFallback(set) {
  const have = new Set(set.map((g) => g.ch)), out = set.slice();
  for (const c of L.optional || "") if (!have.has(c)) { const g = fallbackGlyph(c); if (g) out.push(g); }
  return out;
}
async function placeMany(list, onProgress) {
  list = await withDerived(list);
  await ensureSizeStats();
  const even = await evenTarget(), smooth = +$("pv-smooth").value / 100, sizeEven = $("pv-size-even").value;
  const key = (g) => g.char + hash(g.png) + "|" + even + "|" + smooth + "|" + sizeEven + "|" + $("pv-prop").checked;
  const todo = list.filter((g) => !placedCache.has(key(g)));
  // 한 번에 500자씩 (직접 쓴 글자 442자가 한 묶음에 들어가야 마침표·쉼표 크기가 한글과 맞는다)
  for (let i = 0; i < todo.length; i += 500) {
    const part = todo.slice(i, i + 500);
    const set = await buildGlyphSet(part, null, even, smooth);
    const byCh = new Map(set.map((p) => [p.ch, p]));
    for (const g of part) placedCache.set(key(g), byCh.get(g.char) || null);
    if (onProgress) onProgress(Math.min(i + 500, todo.length), todo.length);
  }
  return withFallback(list.map((g) => placedCache.get(key(g))).filter(Boolean));
}
const useAI = () => col.ai.size > 0 && $("pv-use-ai").checked;
// 글꼴에 넣을 글자: 직접 쓴 글자(고른 후보), 없으면 AI 글자
function fontSources(aiFilter) {
  const list = CHARS.filter((c) => col.byChar.has(c)).map((c) => ({ char: c, png: pickedGlyph(c).png }));
  const own = new Set(list.map((g) => g.char));
  const ai = [];
  if (useAI()) for (const [c, g] of col.ai) if (!own.has(c) && (!aiFilter || aiFilter.has(c))) ai.push({ char: c, png: g.png, ai: true });
  return { list: list.concat(ai), aiChars: new Set(ai.map((g) => g.char)) };
}
async function ensureFont() {
  const textAI = new Set([...($("pv-text").value + homeText())].filter((c) => col.ai.has(c)));
  const key = `${colVersion}|${useAI()}|${$("pv-even").checked ? $("pv-weight").value : "off"}|${$("pv-smooth").value}|${$("pv-size-even").value}|${$("pv-prop").checked}|${[...textAI].sort().join("")}`;
  if (pv.key === key && pv.family) return;
  if (pv.building) { await pv.building; return ensureFont(); }
  pv.building = (async () => {
    const { list, aiChars } = fontSources(textAI);
    if (!list.length) { Object.assign(pv, { family: null, chars: new Set(), aiChars: new Set(), key }); return; }
    $("pv-status").textContent = "글꼴을 만드는 중입니다…";
    const set = await placeMany(list, (i, n) => { if (n > 20) $("pv-status").textContent = `글꼴을 만드는 중입니다… (${i}/${n})`; });
    const bytes = buildTTF(set, "Preview");
    const family = `HandPreview${++pv.faceNo}`;
    const face = new FontFace(family, bytes.buffer.slice(0));
    await face.load();
    document.fonts.add(face);
    Object.assign(pv, { family, chars: new Set(set.map((g) => g.ch)), aiChars, key, crowded: new Set(set.filter((g) => g.crowded).map((g) => g.ch)) });
    const fb = set.filter((g) => g.fallback).length, own = set.length - aiChars.size - fb;
    $("pv-status").textContent = `직접 쓴 글자 ${own}자${fb ? ` · 나눔손글씨 붓 영문 ${fb}자` : ""}${col.ai.size ? ` · AI가 만든 글자 ${col.ai.size}자 있음${useAI() ? "" : " (쓰지 않음)"}` : ""}`;
  })();
  try { await pv.building; }
  catch { $("pv-status").textContent = "글꼴을 만들지 못했습니다. 글자 몇 개를 지우고 다시 해 보시거나, 이 문제를 알려 주세요."; }
  finally { pv.building = null; }
}
function renderPreview() {
  const text = $("pv-text").value, out = $("pv-out"), markAI = $("pv-mark-ai").checked;
  out.style.fontSize = $("pv-size").value + "px";
  out.style.fontFamily = pv.family ? `"${pv.family}", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif` : "";
  out.replaceChildren();
  const missing = [], aiUsed = [];
  let run = "";
  const flush = () => { if (run) { out.append(document.createTextNode(run)); run = ""; } };
  for (const ch of text) {
    const isAI = pv.aiChars.has(ch);
    if (/\s/.test(ch) || (pv.chars.has(ch) && !(isAI && markAI))) { run += ch; if (isAI && !aiUsed.includes(ch)) aiUsed.push(ch); continue; }
    flush();
    const sp = document.createElement("span"); sp.textContent = ch;
    if (pv.chars.has(ch)) {
      // AI 글자는 눌러서 바로 고칠 수 있다
      sp.className = "ai"; sp.tabIndex = 0; sp.setAttribute("role", "button"); sp.title = "눌러서 고치기";
      sp.setAttribute("aria-label", `AI 글자 ${ch} 고치기`);
      sp.addEventListener("click", () => editAI(ch, "preview"));
      sp.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); editAI(ch, "preview"); } });
      if (!aiUsed.includes(ch)) aiUsed.push(ch);
    }
    else { sp.className = "missing"; if (!missing.includes(ch)) missing.push(ch); }
    out.append(sp);
  }
  flush();
  const parts = [];
  if (missing.length) parts.push(`아직 없는 글자 ${missing.length}자: ${missing.join(" ")}`);
  if (aiUsed.length) parts.push(`AI가 만든 글자 ${aiUsed.length}자: ${aiUsed.join(" ")}`);
  const crowded = [...new Set([...text].filter((c) => pv.crowded && pv.crowded.has(c)))];
  if (crowded.length) parts.push(`획이 빽빽해 굵기를 덜 맞춘 글자: ${crowded.join(" ")}`);
  $("pv-missing").textContent = parts.length ? parts.join(" · ") : text.trim() ? "이 문장의 글자는 모두 직접 쓴 글씨입니다." : "";
  $("pv-ai-legend").hidden = !col.ai.size;
  $("pv-ai-box").hidden = !col.ai.size;
  document.body.dataset.pvMissing = missing.join("");
  document.body.dataset.pvAi = aiUsed.join("");
}
let pvTimer = 0;
async function refreshPreview() {
  renderPreview();
  await ensureFont();
  renderPreview();
  document.body.dataset.pvReady = String(colVersion);
}
function schedulePreview() { renderPreview(); clearTimeout(pvTimer); pvTimer = setTimeout(refreshPreview, 250); }
async function downloadFont() {
  const msg = $("pv-dl-msg"), say = (t, k) => { msg.textContent = t; msg.dataset.kind = k || ""; };
  const { list, aiChars } = fontSources(null);
  if (!list.length) return say("아직 모인 글자가 없어서 글꼴을 만들 수 없습니다.", "error");
  if (fqBlocking()) { renderMust(); return say(`자주 쓰는 AI 글자 ${fqInfo().left.length}자를 아직 확인하지 않았습니다. 5단계 '자주 쓰는 글자 확인'을 마치면 저장할 수 있어요.`, "error"); }
  $("pv-download").disabled = true;
  try {
    const set = await placeMany(list, (i, n) => { if (n > 50) say(`글꼴을 만드는 중입니다… ${i}/${n}자`); });
    const name = $("pv-name").value.trim() || "우리 손글씨";
    const bytes = buildTTF(set, name);
    const filename = `handwriting-font-${today()}.ttf`;
    await saveFile(filename, bytes, "font/ttf");
    const fb = set.filter((g) => g.fallback).length;
    try { localStorage.setItem("fontSaved", "1"); } catch {}
    renderHome();
    say(`"${filename}" (${set.length}자${aiChars.size ? `, 그중 AI가 만든 글자 ${aiChars.size}자` : ""}${fb ? `, 나눔손글씨 붓 영문 ${fb}자` : ""}, ${Math.round(bytes.length / 1024)}KB)를 저장했습니다. 글꼴 이름은 "${name}"입니다.` +
      (fb ? " 나눔손글씨 붓 영문이 들어 있어 이 글꼴은 SIL 오픈 폰트 라이선스(OFL 1.1)를 따릅니다. 개인적으로 쓰는 데는 제한이 없습니다." : ""), "ok");
  } catch (e) {
    const code = e && e.code;
    if (code === "declined") say("저장을 취소했습니다.");
    else if (code === "rate_limited") say("이미 저장 확인 창이 열려 있습니다. 그 창에서 먼저 골라 주세요.");
    else say("이 화면에서는 파일을 저장할 수 없습니다. 컴퓨터 브라우저에서 index.html 파일을 열어 받아 주세요.", "error");
  } finally { $("pv-download").disabled = false; renderMust(); }
}
async function clearAI(btn) {
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "정말 지울까요? 한 번 더 누르기"; return; }
  btn.dataset.armed = ""; btn.textContent = "AI 글자 모두 지우기";
  const ids = [...col.ai.values()].map((g) => g.id);
  await tx("glyphs", "readwrite", (g) => { for (const id of ids) g.delete(id); });
  try { localStorage.removeItem("aiReviewDone"); } catch {}
  rv.found = null;
  await loadCollection();
  renderAll();
}

// ================= 검수: 이상해 보이는 글자만 하나씩 (review.js) =================
// mode "ai": 5단계 AI 글자 다듬기, "hand": 3단계 '이상한 글자 찾기'
// 확인한 글자는 글자 기록에 reviewed(그림의 지문)를 남긴다. 그림이 바뀌면 다시 검사한다.
const rv = { mode: null, list: [], i: 0, found: null, scanning: false };
const RV_WEIGHT = { line: 3, break: 2.5, smudge: 2, thin: 1.8, speck: 1.5, crowd: 1 };
const isReviewed = (g) => g.reviewed === hash(g.png);
function aiReviewDone() { try { return localStorage.getItem("aiReviewDone") === "1"; } catch { return false; } }
function setAiReviewDone(v) { try { v ? localStorage.setItem("aiReviewDone", "1") : localStorage.removeItem("aiReviewDone"); } catch {} }
// 글자들을 훑어 이상해 보이는 것만 (심한 것부터)
async function scanGlyphs(glyphs, src, onProgress) {
  const out = [];
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    if (!isReviewed(g)) {
      const iss = inspectGlyph(await glyphAlpha(g.png), g.char, src);
      if (iss.length) out.push({ g, iss, score: iss.reduce((t, x) => t + RV_WEIGHT[x.type] * (x.count || 1), 0) });
    }
    if (i % 40 === 0) { if (onProgress) onProgress(i / glyphs.length); await new Promise((r) => setTimeout(r)); }
  }
  return out.sort((p, q) => q.score - p.score);
}
// 글자 기록 하나를 바꿔 저장하고, 모음(메모리)에도 바로 반영한다 (1만 자를 다시 읽지 않게)
async function putGlyph(rec) {
  await tx("glyphs", "readwrite", (st) => st.put(rec));
  if (rec.ai) col.ai.set(rec.char, rec);
  else { const l = col.byChar.get(rec.char); if (l) { const k = l.findIndex((x) => x.id === rec.id); if (k >= 0) l[k] = rec; } }
  colVersion++;
}
function rvSummary(found) {
  const cnt = {};
  for (const f of found) for (const it of f.iss) cnt[it.type] = (cnt[it.type] || 0) + 1;
  return Object.entries(cnt).sort((a, b) => RV_WEIGHT[b[0]] - RV_WEIGHT[a[0]]).map(([t, n]) => `${REVIEW_LABEL[t]} ${n}자`);
}
// 5단계 화면
function renderReviewPanel() {
  const aiN = col.ai.size;
  $("rv-scan").disabled = !aiN || rv.scanning;
  $("tab-review").querySelector(".nav-t b").textContent = "AI 글자 다듬기";
  if (!aiN) {
    $("rv-state").textContent = "아직 AI 글자가 없습니다. 4단계 'AI로 채우기'를 먼저 해 주세요.";
    $("rv-sum").textContent = ""; $("rv-start").hidden = true; $("rv-types").replaceChildren(); $("rv-bulk-row").hidden = true;
    return;
  }
  const f = rv.found;
  if (!f) {
    $("rv-state").textContent = aiReviewDone() ? "검수를 마쳤습니다. AI 글자를 다시 만들거나 고치면 다시 검사할 수 있습니다." : `AI 글자 ${aiN.toLocaleString("ko-KR")}자를 검사할 차례입니다.`;
    $("rv-sum").textContent = "AI 글자 전체를 훑어 이상해 보이는 글자만 골라냅니다. 1만 자 기준 1분쯤 걸립니다.";
    $("rv-start").hidden = true; $("rv-types").replaceChildren(); $("rv-bulk-row").hidden = true;
    $("rv-scan").lastChild.textContent = "검사하기";
    return;
  }
  const left = f.filter((x) => !isReviewed(x.g));
  $("rv-scan").lastChild.textContent = "다시 검사하기";
  $("rv-state").textContent = left.length ? `이상해 보이는 글자 ${left.length.toLocaleString("ko-KR")}자를 찾았습니다.` : "이상해 보이는 글자가 없습니다. 검수를 마쳤어요.";
  $("rv-sum").textContent = left.length ? "나머지 글자는 확인하지 않아도 됩니다. '검수 시작'을 누르면 하나씩 보여 드립니다." : "";
  $("rv-start").hidden = !left.length;
  $("rv-types").replaceChildren(...rvSummary(left).map((t) => { const c = document.createElement("span"); c.className = "chip"; c.textContent = t; return c; }));
  const easy = left.filter((x) => x.iss.every((it) => it.erasable));
  $("rv-bulk-row").hidden = !easy.length;
  $("rv-bulk-text").textContent = `그중 ${easy.length}자는 떨어진 점·흐린 얼룩·테두리 선만 있는 글자입니다. 하나씩 보지 않고 표시된 부분만 한꺼번에 지울 수도 있어요.`;
}
async function scanAI() {
  rv.scanning = true; $("rv-scan").disabled = true; $("rv-track").hidden = false; $("rv-start").hidden = true;
  $("rv-state").textContent = "검사하는 중입니다…";
  const glyphs = [...col.ai.values()];
  rv.found = await scanGlyphs(glyphs, "ai", (fr) => { $("rv-bar").style.width = Math.round(fr * 100) + "%"; $("rv-state").textContent = `검사하는 중입니다… ${Math.round(fr * 100)}%`; });
  rv.scanning = false; $("rv-track").hidden = true;
  if (!rv.found.length) setAiReviewDone(true);
  renderReviewPanel(); renderHome();
  document.body.dataset.rvScanned = String(rv.found.length);
}
// 표시된 부분을 지운 그림
async function erasedPng(g, iss) {
  const al = await glyphAlpha(g.png), px = iss.filter((it) => it.erasable).flatMap((it) => it.px);
  const out = eraseIssuePixels(al, px), c = document.createElement("canvas");
  c.width = c.height = out.s;
  const x = c.getContext("2d"), im = x.createImageData(out.s, out.s);
  for (let i = 0; i < out.a.length; i++) { im.data[i * 4] = 22; im.data[i * 4 + 1] = 24; im.data[i * 4 + 2] = 26; im.data[i * 4 + 3] = Math.round(out.a[i] * 255); }
  x.putImageData(im, 0, 0);
  return c.toDataURL("image/png");
}
$("rv-bulk").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "정말 지울까요? 한 번 더 누르기"; return; }
  btn.dataset.armed = ""; btn.textContent = "한꺼번에 지우기"; btn.disabled = true;
  const easy = rv.found.filter((x) => !isReviewed(x.g) && x.iss.every((it) => it.erasable));
  for (let i = 0; i < easy.length; i++) {
    const { g, iss } = easy[i], png = await erasedPng(g, iss);
    const rec = { ...g, png, orig: g.orig || g.png, reviewed: hash(png) };
    await putGlyph(rec); easy[i].g = rec;
    if (i % 20 === 0) $("rv-bulk-msg").textContent = `지우는 중입니다… ${i}/${easy.length}`;
  }
  btn.disabled = false;
  $("rv-bulk-msg").textContent = `${easy.length}자의 표시된 부분을 지웠습니다. 지운 글자는 '고치기'의 '처음 자른 모양으로'로 되돌릴 수 있습니다.`;
  if (!rv.found.some((x) => !isReviewed(x.g))) setAiReviewDone(true);
  renderReviewPanel(); renderAll();
});
// 검수: 이상해 보이는 글자를 하나씩 고치기 창에 바로 연다.
// 고치기 창 위에 찾은 것과 진행 막대, 아래에 '이상 없음'과 '저장하고 다음'이 생긴다. 다 보면 '검수 끝' 창.
const rvModeName = () => rv.mode === "ai" ? "AI 글자 검수" : "직접 쓴 글자 검수";
function openReview(mode, list) {
  Object.assign(rv, { mode, list, i: 0 });
  delete document.body.dataset.rvDone;
  rvShow();
}
function closeReview() {
  $("review").hidden = true;
  if (rv.mode === "ai") renderReviewPanel();
  renderAll();
}
function rvShow() {
  const n = rv.list.length;
  if (rv.i >= n) {
    ed.review = false; $("editor").hidden = true;
    if (rv.mode === "ai") setAiReviewDone(true);
    $("rv-title").textContent = rvModeName();
    $("rv-done-text").textContent = `이상해 보이던 글자 ${n}자를 모두 확인했습니다.`;
    $("rv-done-next").hidden = rv.mode !== "ai";
    $("review").hidden = false;
    document.body.dataset.rvDone = "1";
    return;
  }
  const { g, iss } = rv.list[rv.i];
  document.body.dataset.rvChar = g.char;
  openEditor(g.char, g, null, { review: iss, after: (rec) => { rv.list[rv.i].g = rec; rv.i++; rvShow(); } });
}
// 고치기 창을 검수용으로 꾸민다 (openEditor에서 부른다)
function rvDecorate(iss) {
  $("ed-rv").hidden = !iss; $("rv-ok").hidden = !iss;
  $("rv-erase").hidden = !iss || !iss.some((it) => it.erasable);
  $("ed-save-t").textContent = iss ? "저장하고 다음" : "저장";
  if (!iss) return; // 검수가 아닐 때(보통 고치기)는 검수 목록을 보지 않는다
  const n = rv.list.length, g = rv.list[rv.i].g;
  $("rv-mode").textContent = rvModeName();
  $("rv-prog").style.width = `${Math.round((rv.i / Math.max(n, 1)) * 100)}%`;
  $("rv-count").textContent = `${rv.i + 1} / ${n}`;
  $("rv-prev").disabled = rv.i === 0;
  $("ed-title").textContent = `"${g.char}" ${iss.map((it) => it.label).join(" · ")}`;
  $("rv-reasons").replaceChildren(...iss.map((it) => { const li = document.createElement("li"); li.textContent = it.label + (REVIEW_TIP[it.type] ? ` — ${REVIEW_TIP[it.type]}` : ""); return li; }));
}
const edEdited = () => ed.hist.length > 1;
async function rvOk() {
  const cur = rv.list[rv.i];
  // 다음 글자가 아직 열리는 중이면(빠르게 두 번 누름) 무시한다
  if (!cur || !ed.review || ed.g !== cur.g || edEdited()) return;
  if (!isReviewed(cur.g)) { const rec = { ...cur.g, reviewed: hash(cur.g.png) }; await putGlyph(rec); cur.g = rec; }
  rv.i++; rvShow();
}
// 표시된 부분 지우기: 고치기 화면의 그림에서 지운다 (되돌리기 가능). 저장은 '저장하고 다음'으로
function rvErase() {
  if (!ed.review || !ed.review.some((it) => it.erasable)) return;
  const c = ed.data, x = c.getContext("2d"), im = x.getImageData(0, 0, c.width, c.height), a = new Float32Array(c.width * c.height);
  for (let i = 0; i < a.length; i++) a[i] = im.data[i * 4 + 3] / 255;
  const out = eraseIssuePixels({ a, s: c.width }, ed.review.filter((it) => it.erasable).flatMap((it) => it.px));
  for (let i = 0; i < a.length; i++) im.data[i * 4 + 3] = Math.round(out.a[i] * 255);
  x.putImageData(im, 0, 0);
  edCommit(); edView();
}
$("rv-ok").addEventListener("click", rvOk);
$("rv-erase").addEventListener("click", rvErase);
$("rv-prev").addEventListener("click", () => { if (rv.i > 0) { rv.i--; rvShow(); } });
$("rv-skip-all").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "남은 글자를 모두 이상 없음으로 할까요? 한 번 더 누르기"; return; }
  btn.dataset.armed = ""; btn.textContent = "나머지 모두 건너뛰기";
  const rest = rv.list.slice(rv.i).filter((x) => !isReviewed(x.g));
  await tx("glyphs", "readwrite", (st) => { for (const x of rest) { x.g = { ...x.g, reviewed: hash(x.g.png) }; st.put(x.g); } });
  for (const x of rest) { if (x.g.ai) col.ai.set(x.g.char, x.g); else { const l = col.byChar.get(x.g.char); const k = l ? l.findIndex((y) => y.id === x.g.id) : -1; if (k >= 0) l[k] = x.g; } }
  colVersion++;
  rv.i = rv.list.length; rvShow();
});
$("rv-close").addEventListener("click", closeReview);
$("rv-done-close").addEventListener("click", closeReview);
$("rv-done-next").addEventListener("click", () => { closeReview(); showTab("preview"); });
$("rv-scan").addEventListener("click", scanAI);
$("rv-start").addEventListener("click", () => openReview("ai", rv.found.filter((x) => !isReviewed(x.g))));
// 3단계: 직접 쓴 글자(고른 후보) 중 이상한 것 찾기
$("rv-hand").addEventListener("click", async () => {
  const btn = $("rv-hand"), msg = $("center-msg");
  btn.disabled = true; msg.textContent = "직접 쓴 글자를 검사하는 중입니다…";
  const glyphs = CHARS.filter((c) => col.byChar.has(c)).map((c) => pickedGlyph(c));
  const found = await scanGlyphs(glyphs, "hand", (fr) => { msg.textContent = `직접 쓴 글자를 검사하는 중입니다… ${Math.round(fr * 100)}%`; });
  btn.disabled = false;
  msg.textContent = found.length ? `이상해 보이는 글자 ${found.length}자를 찾았습니다 (${rvSummary(found).join(", ")}).` : "이상해 보이는 글자가 없습니다.";
  document.body.dataset.rvScanned = String(found.length);
  if (found.length) openReview("hand", found);
});
// 검수 창 단축키

// ================= 5단계 ①: AI가 배운 글자 조각 =================
// 조각(초성 19·중성 21·받침 27)마다 그 조각이 들어간 글자를 AI로 그려, 조각 부분만 주황색으로 보여 준다.
// 조각 부분은 같은 글자에서 그 조각만 다른 것으로 바꿔 그린 그림과 달라지는 곳으로 찾는다.
// 조각을 누르면 그 조각을 익힌 내 글씨(본보기)가 나오고, 이상한 것을 빼거나 고치면 바로 다시 그린다.
// 뺀 것은 글자 기록에 aiSkip(뺀 자리 번호)으로 남아, 다음에 AI 글자를 만들 때도 빠진다.
const pc = { s: null, busy: false, t: null, sel: null, stop: false, tiles: new Map(), changed: new Set() };
const PC_COLOR = [224, 98, 42];
const pcSyl = (c, j, o) => String.fromCharCode(AI_FIRST + (c * 21 + j) * 28 + o);
const pcName = (a) => { const [p, v] = aiSlot(a); return AI_PART_NAMES[p][v]; };
const pcLearned = (p, v) => pc.s && pc.s.count(AI_BASE[p] + v) > 0;
// 자리 p에서 익힌 조각 가운데 바라는 순서대로 하나 (없으면 아무거나)
function pcPrefer(p, wish) {
  for (const v of wish) if (pcLearned(p, v)) return v;
  for (let v = p === 2 ? 1 : 0; v < AI_N[p]; v++) if (pcLearned(p, v)) return v;
  return -1;
}
const VOWEL_KIND = (v) => ("ㅏㅐㅑㅒㅓㅔㅕㅖㅣ".includes(AI_JUNG[v]) ? 0 : "ㅗㅛㅜㅠㅡ".includes(AI_JUNG[v]) ? 1 : 2);
// 조각 a가 들어간 글자 [초성, 중성, 받침]: 대표 하나 또는 보기 여러 개
function pcSamples(a, many) {
  const [p, v] = aiSlot(a);
  // 초성 조각: [중성, 받침] 가·고·건·굴 / 중성 조각: [초성, 받침] 아·가·반·살 / 받침 조각: [초성, 중성] 아·머·보·수
  const wishes = p === 0 ? [[0, 0], [8, 0], [4, 4], [13, 8]] : p === 1 ? [[11, 0], [0, 0], [7, 4], [9, 8]] : [[11, 0], [6, 4], [7, 8], [9, 13]];
  const out = [];
  for (const w of many ? wishes : wishes.slice(0, 1)) {
    const parts = p === 0 ? [v, pcPrefer(1, [w[0]]), w[1] && pcLearned(2, w[1]) ? w[1] : 0]
      : p === 1 ? [pcPrefer(0, [w[0]]), v, w[1] && pcLearned(2, w[1]) ? w[1] : 0]
      : [pcPrefer(0, [w[0]]), pcPrefer(1, [w[1]]), v];
    if (parts.every((x) => x >= 0)) { const c = pcSyl(...parts); if (!out.some((o) => o.c === c)) out.push({ c, parts }); }
  }
  return out;
}
// 조각만 다른 것으로 바꾼 글자 3개 (같은 짜임새끼리: 받침은 다른 받침, 모음은 같은 모양 갈래에서 모양이 다른 것부터)
const PC_ALT = [[11, 0, 6, 9, 2, 18], null, [21, 4, 16, 19, 1, 8]];
const PC_ALT_VOWEL = [[4, 0, 20, 6, 2, 1, 5], [8, 13, 18, 12, 17], [9, 14, 19, 11, 16, 10, 15]];
function pcAlts(parts, p) {
  const v = parts[p], order = p === 1 ? PC_ALT_VOWEL[VOWEL_KIND(v)] : PC_ALT[p], out = [];
  for (const x of order) {
    if (x === v || !pcLearned(p, x)) continue;
    const q = [...parts]; q[p] = x; out.push(pcSyl(...q));
    if (out.length === 3) break;
  }
  return out;
}
// 정사각형 이웃(반지름 r) 안에 하나라도 있으면 1
function pcDilate(m, r) {
  const S = AI_SIZE, h = new Uint8Array(S * S), out = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    for (let k = Math.max(0, x - r); k <= Math.min(S - 1, x + r) && !v; k++) v = m[y * S + k];
    h[y * S + x] = v;
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    for (let k = Math.max(0, y - r); k <= Math.min(S - 1, y + r) && !v; k++) v = h[k * S + x];
    out[y * S + x] = v;
  }
  return out;
}
// 조각이 놓일 수 있는 대략의 자리 (글자 잉크 상자 안 0~1 비율). 한글 짜임: 모음 모양(세로·가로·섞임)과 받침 여부에 따라
// 자리마다 넉넉하게 잡아, 찾은 조각이 다른 조각 자리로 번지지 않게 막는 데만 쓴다.
function pcZone(parts, p, x, y) {
  const k = VOWEL_KIND(parts[1]), jong = parts[2] > 0;
  if (p === 2) return y > (k === 0 ? 0.5 : 0.55);
  if (k === 0) return p === 0 ? x < 0.62 && (!jong || y < 0.68) : x > 0.38 && (!jong || y < 0.72);
  if (k === 1) return p === 0 ? y < (jong ? 0.48 : 0.6) : y > (jong ? 0.28 : 0.38) && (!jong || y < 0.78);
  return p === 0 ? x < 0.72 && y < (jong ? 0.48 : 0.62) : (x > 0.5 || y > (jong ? 0.3 : 0.4)) && (!jong || y < 0.75);
}
// 조각 자리 찾기. 조각 하나만 바꿔도 AI는 글자 전체를 조금씩 다르게 그리므로, 몇 칸 움직인 정도의 차이는 보지 않는다.
//  1) 씨앗: 조각만 바꾼 글자(alts)의 획 근처에 없는 이 글자의 획, 그리고 alts에만 있는 획에 붙은 이 글자의 획
//     (ㅣ처럼 다른 조각(ㅏ)에 포함되는 모양도 찾으려고)
//  2) 씨앗에서 이 글자의 획을 따라 넓힌다. 모두 그 조각이 놓일 수 있는 자리(pcZone) 안에서만
function pcMask(g, alts, t, parts, p) {
  const S = AI_SIZE, N = S * S, tb = t * 255, ink = new Uint8Array(N), seed = new Uint8Array(N), zone = new Uint8Array(N);
  let x0 = S, y0 = S, x1 = -1, y1 = -1;
  for (let i = 0; i < N; i++) if ((ink[i] = g[i] < tb ? 1 : 0)) { const x = i % S, y = (i - x) / S; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return zone;
  for (let i = 0; i < N; i++) { const x = i % S, y = (i - x) / S; zone[i] = pcZone(parts, p, (x - x0) / Math.max(1, x1 - x0), (y - y0) / Math.max(1, y1 - y0)) ? 1 : 0; }
  const nearInk = pcDilate(ink, 3);
  for (const h of alts) {
    const o = new Uint8Array(N);
    for (let i = 0; i < N; i++) o[i] = h[i] < tb ? 1 : 0;
    const nearAlt = pcDilate(o, 3), only = new Uint8Array(N);
    for (let i = 0; i < N; i++) { if (ink[i] && !nearAlt[i]) seed[i] = 1; if (o[i] && !nearInk[i]) only[i] = 1; }
    const touch = pcDilate(pcDenoise(only), 3);
    for (let i = 0; i < N; i++) if (ink[i] && touch[i]) seed[i] = 1;
  }
  for (let i = 0; i < N; i++) seed[i] &= zone[i];
  let m = pcDenoise(seed);
  for (let k = 0; k < 24; k++) { const d = pcDilate(m, 1); for (let i = 0; i < N; i++) d[i] &= ink[i] & zone[i]; m = d; }
  const out = pcDilate(m, 1);
  for (let i = 0; i < N; i++) out[i] &= zone[i] | m[i];
  return out;
}
// 이웃이 거의 없는 외톨이 칸은 버린다
function pcDenoise(c) {
  const S = AI_SIZE, out = new Uint8Array(S * S);
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const i = y * S + x;
    if (!c[i]) continue;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += c[i + dy * S + dx];
    if (n >= 4) out[i] = 1;
  }
  return out;
}
// 조각 a가 들어간 글자들을 그려 조각 부분을 칠한 PNG로: [{c, png}]
async function pcPaint(list, a) {
  const [p] = aiSlot(a), need = new Set();
  for (const it of list) { need.add(it.c); it.alts = pcAlts(it.parts, p); it.alts.forEach((x) => need.add(x)); }
  const g = await pc.s.draw([...need]);
  return list.map((it) => {
    const mask = it.alts.length ? pcMask(g.get(it.c), it.alts.map((x) => g.get(x)), pc.t, it.parts, p) : null;
    return { c: it.c, png: aiPngOf(g.get(it.c), pc.t, (i) => (mask && mask[i] ? PC_COLOR : null)) };
  });
}
const pcMsg = (t) => { $("pc-msg").textContent = t; };
function pcClose() {
  if (pc.s) { pc.s.close(); pc.s = null; }
  pc.busy = false; pc.sel = null; pc.tiles.clear();
  $("pc-grid").hidden = true; $("pc-detail").hidden = true; $("pc-track").hidden = true; $("pc-stop").hidden = true;
  renderPieces();
}
function renderPieces() {
  const can = !!col.byChar.size;
  $("pc-open").disabled = pc.busy || !can || !!aiRun.stopper;
  $("pc-open").lastChild.textContent = pc.s ? "조각 다시 보기" : "조각 보기";
  $("pc-remake").hidden = !pc.s || !pc.changed.size || !col.ai.size || pc.busy;
  if (!pc.s && !pc.busy) pcMsg(can ? "조각을 그리려면 AI 모델이 필요합니다. 처음 그릴 때 1~2분쯤 걸립니다." : "직접 쓴 한글이 아직 없습니다.");
}
async function pcStart() {
  if (pc.busy) return;
  if (!(await aiModelGet().catch(() => null))) { pcMsg("AI 모델 파일이 없습니다. 4단계 'AI로 채우기'에서 모델 파일을 먼저 골라 주세요."); return; }
  if (pc.s) { pc.s.close(); pc.s = null; }
  Object.assign(pc, { busy: true, stop: false, sel: null });
  pc.tiles.clear();
  $("pc-detail").hidden = true; $("pc-grid").hidden = true;
  $("pc-track").hidden = false; $("pc-stop").hidden = false; renderPieces();
  const bar = (f) => { $("pc-bar").style.width = Math.round(f * 100) + "%"; };
  try {
    const refs = await aiTrainRefs();
    pc.s = await aiPieceSession({ refs, workers: window.AI_WORKERS || aiWorkers(), onStatus: (t, f) => { pcMsg(t); bar(f); } });
    if (pc.stop) throw new Error("멈춤");
    // 조각마다 대표 글자 하나
    const all = [];
    for (let a = 0; a < AI_ADDRS; a++) if (a !== AI_BASE[2] && pc.s.count(a)) all.push(a);
    const reps = new Map(all.map((a) => [a, pcSamples(a, false)[0]]));
    // 굵기 기준: 마지막으로 AI 글자를 만들 때 쓴 것 (없으면 대표 글자로 정한다)
    let t = null;
    try { t = parseFloat(localStorage.getItem("aiT")); } catch {}
    if (!(t > 0)) t = pc.s.pickT([...(await pc.s.draw([...new Set([...reps.values()].filter(Boolean).map((r) => r.c))])).values()]);
    pc.t = t;
    buildPieceGrid();
    for (let k = 0; k < all.length; k += 6) {
      if (pc.stop || !pc.s) throw new Error("멈춤");
      const chunk = all.slice(k, k + 6);
      for (const a of chunk) { const r = reps.get(a); if (r) { const [out] = await pcPaint([r], a); pcTileImg(a, out); } }
      bar(0.5 + (0.5 * (k + chunk.length)) / all.length);
      pcMsg(`조각을 그리는 중입니다… ${Math.min(k + chunk.length, all.length)}/${all.length}`);
    }
    const few = all.filter((a) => pc.s.count(a) === 1).length;
    pcMsg(`AI가 익힌 조각 ${all.length}개입니다.${few ? ` 노란 글씨 조각 ${few}개는 본보기가 하나뿐이라, 그 글씨가 이상하면 조각도 이상해집니다.` : ""} 이상해 보이는 조각을 눌러 보세요.`);
    document.body.dataset.pcReady = "1";
  } catch (e) {
    if (pc.stop) { pcMsg("멈췄습니다."); if (pc.s) { pc.s.close(); pc.s = null; } $("pc-grid").hidden = true; }
    else pcMsg(`조각을 그리지 못했습니다: ${e.message}. 컴퓨터의 크롬이나 엣지에서 다시 해 보세요.`);
  } finally {
    pc.busy = false; $("pc-track").hidden = true; $("pc-stop").hidden = true; renderPieces();
  }
}
function buildPieceGrid() {
  const box = $("pc-grid");
  box.replaceChildren();
  for (let p = 0; p < 3; p++) {
    const row = document.createElement("div"); row.className = "pc-row";
    const t = document.createElement("p"); t.className = "label"; t.textContent = AI_PART_TITLES[p]; row.append(t);
    const tiles = document.createElement("div"); tiles.className = "pc-tiles";
    for (let v = p === 2 ? 1 : 0; v < AI_N[p]; v++) {
      const a = AI_BASE[p] + v, n = pc.s.count(a), b = document.createElement("button");
      b.type = "button"; b.className = "pc-tile"; b.dataset.addr = a; b.setAttribute("aria-pressed", "false");
      const im = new Image(); im.alt = "";
      const nm = document.createElement("b"); nm.textContent = pcName(a);
      const sm = document.createElement("small");
      b.append(im, nm, sm);
      if (!n) { b.disabled = true; sm.textContent = "본보기 없음"; im.hidden = true; }
      else b.addEventListener("click", () => pcOpenPiece(a));
      tiles.append(b); pc.tiles.set(a, b);
      pcTileMeta(a);
    }
    row.append(tiles); box.append(row);
  }
  box.hidden = false;
}
function pcTileMeta(a) {
  const b = pc.tiles.get(a);
  if (!b || !pc.s) return;
  const n = pc.s.count(a), off = pc.s.sources(a).length - n;
  if (!n) return;
  b.dataset.few = n === 1 ? "1" : "";
  b.dataset.changed = pc.changed.has(a) ? "1" : "";
  b.querySelector("small").textContent = `본보기 ${n}개${off ? ` · 뺌 ${off}` : ""}`;
  b.setAttribute("aria-label", `${pcName(a)} (${AI_PART_TITLES[aiSlot(a)[0]]}) 조각, 본보기 ${n}개`);
}
function pcTileImg(a, out) { const b = pc.tiles.get(a); if (b) { const im = b.querySelector("img"); im.src = out.png; im.alt = out.c; } }
// 조각 하나 자세히: 보기 글자와 본보기
async function pcOpenPiece(a) {
  if (!pc.s) return;
  pc.sel = a;
  for (const [k, b] of pc.tiles) b.setAttribute("aria-pressed", String(k === a));
  const [p] = aiSlot(a);
  $("pc-d-title").textContent = `'${pcName(a)}' ${AI_PART_TITLES[p]} 조각`;
  $("pc-detail").hidden = false;
  pcRenderSources(a);
  await pcRenderExamples(a);
  $("pc-detail").scrollIntoView({ block: "nearest", behavior: "smooth" });
}
async function pcRenderExamples(a) {
  const box = $("pc-d-ex");
  box.setAttribute("aria-busy", "true");
  const out = await pcPaint(pcSamples(a, true), a);
  if (pc.sel !== a) return;
  box.replaceChildren(...out.map((o) => {
    const f = document.createElement("figure"), im = new Image(), c = document.createElement("figcaption");
    im.src = o.png; im.alt = o.c; c.textContent = o.c + (col.byChar.has(o.c) ? " (직접 쓴 글자 있음)" : "");
    f.append(im, c); return f;
  }));
  box.removeAttribute("aria-busy");
  if (out[0]) pcTileImg(a, out[0]);
  document.body.dataset.pcShown = String(a);
}
// 본보기 i의 글자 기록 (후보 목록에서 id로 찾는다)
const pcGlyph = (it) => (col.byChar.get(it.char) || []).find((g) => g.id === it.ref.id) || null;
function pcRenderSources(a) {
  const [p] = aiSlot(a), idx = pc.s.sources(a), n = pc.s.count(a);
  $("pc-d-src-title").textContent = `이 조각을 익힌 내 글씨 (${n}개${idx.length > n ? `, 뺀 것 ${idx.length - n}개` : ""})`;
  $("pc-d-src").replaceChildren(...idx.map((i) => {
    const it = pc.s.items[i], used = !it.skip.has(p), g = pcGlyph(it);
    const card = document.createElement("div"); card.className = "pc-card"; card.dataset.used = used ? "1" : "0";
    const im = new Image(); im.src = it.ref.png; im.alt = `${it.char} 본보기`;
    const sm = document.createElement("small");
    const picked = g && pickedGlyph(it.char) === g;
    sm.textContent = `${it.char} · ${picked ? "고른 글씨" : "다른 후보"}${used ? "" : " · 뺌"}`;
    const row = document.createElement("div"); row.className = "row";
    const tg = document.createElement("button"); tg.type = "button"; tg.className = "btn small " + (used ? "quiet" : "accent");
    tg.textContent = used ? "빼기" : "다시 넣기";
    if (used && n <= 1) { tg.disabled = true; tg.title = "본보기가 하나뿐이라 뺄 수 없습니다. '고치기'로 손보세요."; }
    tg.addEventListener("click", () => pcToggle(a, i, !used));
    const fx = document.createElement("button"); fx.type = "button"; fx.className = "btn small ghost"; fx.textContent = "고치기";
    fx.disabled = !g;
    fx.addEventListener("click", () => pcFix(a, i));
    row.append(tg, fx);
    card.append(im, sm, row);
    return card;
  }));
  if (n <= 1) $("pc-d-msg").textContent = "본보기가 하나뿐인 조각입니다. 이상하면 '고치기'로 그 글씨를 손보거나, 그 글자를 다시 써서 사진으로 넣으세요.";
  else $("pc-d-msg").textContent = "";
}
async function pcToggle(a, i, use) {
  if (!pc.s || pc.busy) return;
  const [p] = aiSlot(a), it = pc.s.items[i];
  $("pc-d-msg").textContent = use ? "다시 넣는 중입니다…" : "빼는 중입니다…";
  await pc.s.setUse(i, p, use);
  const g = pcGlyph(it);
  if (g) {
    const skip = new Set(g.aiSkip || []);
    if (use) skip.delete(p); else skip.add(p);
    const rec = { ...g };
    if (skip.size) rec.aiSkip = [...skip].sort(); else delete rec.aiSkip;
    await putGlyph(rec);
  }
  pc.changed.add(a);
  pcTileMeta(a); pcRenderSources(a); renderPieces();
  await pcRenderExamples(a);
  $("pc-d-msg").textContent = (use ? `'${it.char}'를 다시 넣었습니다.` : `'${it.char}'를 이 조각에서 뺐습니다.`) + (col.ai.size ? " 위 '바뀐 조각으로 AI 글자 다시 만들기'를 누르면 이미 만든 AI 글자에도 반영됩니다." : " 'AI로 채우기'를 하면 반영됩니다.");
}
function pcFix(a, i) {
  const it = pc.s.items[i], g = pcGlyph(it);
  if (!g) return;
  openEditor(it.char, g, null, { after: async (rec) => {
    if (!pc.s) return;
    $("pc-d-msg").textContent = "고친 글씨를 다시 읽는 중입니다…";
    await pc.s.replace(i, rec.png);
    hangulParts(it.char).forEach((v, p) => { if (!it.skip.has(p)) pc.changed.add(AI_BASE[p] + v); });
    for (const k of pc.changed) pcTileMeta(k);
    pcRenderSources(a); renderPieces();
    await pcRenderExamples(a);
    $("pc-d-msg").textContent = `'${it.char}'를 고쳤습니다. 이 글씨가 익히는 조각이 모두 바뀌었습니다.`;
  } });
}
// 바뀐 조각이 들어간 AI 글자를 다시 만든다 (손으로 고친 AI 글자는 그대로)
async function pcRemake() {
  if (!pc.s || pc.busy || !pc.changed.size) return;
  const chars = [...col.ai.values()].filter((g) => !g.orig && hangulParts(g.char).some((v, p) => pc.changed.has(AI_BASE[p] + v))).map((g) => g.char);
  if (!chars.length) { pc.changed.clear(); renderPieces(); return; }
  pc.busy = true; pc.stop = false; renderPieces();
  $("pc-track").hidden = false; $("pc-stop").hidden = false;
  let done = 0;
  try {
    for (let k = 0; k < chars.length; k += 48) {
      if (pc.stop) break;
      const part = chars.slice(k, k + 48), pngs = await pc.s.draw(part, pc.t);
      const recs = part.map((c) => { const o = col.ai.get(c), r = { ...o, png: pngs.get(c), addedAt: Date.now() }; delete r.reviewed; return r; });
      await tx("glyphs", "readwrite", (st) => { for (const r of recs) st.put(r); });
      for (const r of recs) col.ai.set(r.char, r);
      colVersion++;
      done += part.length;
      $("pc-bar").style.width = Math.round((done / chars.length) * 100) + "%";
      pcMsg(`AI 글자를 다시 만드는 중입니다… ${done.toLocaleString("ko-KR")}/${chars.length.toLocaleString("ko-KR")}자`);
    }
    if (done === chars.length) pc.changed.clear();
    for (const a of pc.tiles.keys()) pcTileMeta(a);
    try { localStorage.removeItem("aiReviewDone"); } catch {}
    rv.found = null;
    pcMsg(done === chars.length ? `바뀐 조각이 들어간 AI 글자 ${done.toLocaleString("ko-KR")}자를 다시 만들었습니다. 아래 '자주 쓰는 글자 확인'에서 확인해 주세요.` : `멈췄습니다. ${done.toLocaleString("ko-KR")}자는 다시 만들었습니다.`);
    document.body.dataset.pcRemade = String(done);
  } catch (e) {
    pcMsg(`다시 만들지 못했습니다: ${e.message}`);
  } finally {
    pc.busy = false; $("pc-track").hidden = true; $("pc-stop").hidden = true;
    renderPieces(); renderAll();
  }
}
$("pc-open").addEventListener("click", pcStart);
$("pc-remake").addEventListener("click", pcRemake);
$("pc-stop").addEventListener("click", () => { pc.stop = true; pcMsg("멈추는 중입니다…"); });
$("pc-d-close").addEventListener("click", () => { pc.sel = null; $("pc-detail").hidden = true; for (const b of pc.tiles.values()) b.setAttribute("aria-pressed", "false"); });

// ================= 5단계 ②: 자주 쓰는 글자 확인 (필수) =================
// 일상 글에서 많이 쓰는 글자(frequent.js) 앞 FREQ_MUST자 가운데 AI가 만든 글자는 한 번씩 눈으로 확인해야 글꼴을 저장할 수 있다.
// 한 화면에 FQ_PAGE자씩, 이상한 글자는 눌러 고치고 나머지는 '모두 괜찮아요'. 확인한 글자는 reviewed(그림의 지문)를 남긴다.
const FREQ_MUST = 800; // 일상 글의 99%
const FQ_PAGE = 40;
let fqCache = { v: -1 };
function fqInfo() {
  if (fqCache.v === colVersion) return fqCache;
  const top = [...FREQUENT].slice(0, FREQ_MUST), list = [], missing = [];
  let hand = 0;
  for (const c of top) {
    if (col.byChar.has(c)) hand++;
    else if (col.ai.has(c)) list.push(c);
    else missing.push(c);
  }
  const left = list.filter((c) => !isReviewed(col.ai.get(c)));
  fqCache = { v: colVersion, list, left, missing, hand };
  return fqCache;
}
// 글꼴 저장 전에 확인할 것이 남았는지 (AI 글자를 쓰지 않으면 없음)
const fqBlocking = () => col.ai.size > 0 && $("pv-use-ai").checked && fqInfo().left.length > 0;
function renderFreq() {
  const { list, left, missing, hand } = fqInfo();
  $("fq-desc").textContent = `일상 글에서 가장 많이 쓰는 글자 ${FREQ_MUST}자(글의 99%) 중 직접 쓴 ${hand}자를 뺀 AI 글자 ${list.length}자는 꼭 한 번 눈으로 확인해야 글꼴을 저장할 수 있어요. 많이 쓰는 글자부터 ${FQ_PAGE}자씩 보여 줍니다. 이상한 글자는 눌러서 고치고, 나머지가 괜찮으면 아래 단추를 누르세요.`;
  const done = list.length - left.length;
  $("fq-bar").style.width = (list.length ? Math.round((done / list.length) * 100) : 0) + "%";
  $("fq-state").textContent = !col.ai.size ? "아직 AI 글자가 없습니다. 4단계 'AI로 채우기'를 먼저 해 주세요."
    : left.length ? `${list.length}자 중 ${done}자 확인 (남은 글자 ${left.length}자)` : `자주 쓰는 AI 글자 ${list.length}자를 모두 확인했습니다.`;
  const page = left.slice(0, FQ_PAGE), grid = $("fq-grid");
  grid.replaceChildren(...page.map((c) => {
    const g = col.ai.get(c), b = document.createElement("button");
    b.type = "button"; b.className = "fq-tile"; b.dataset.ch = c; b.setAttribute("aria-label", `${c} 고치기`);
    const im = new Image(); im.src = g.png; im.alt = "";
    const nm = document.createElement("span"); nm.textContent = c;
    b.append(im, nm);
    b.addEventListener("click", () => openEditor(c, col.ai.get(c), null, { after: () => renderFreq() }));
    return b;
  }));
  $("fq-row").hidden = !page.length;
  $("fq-ok-t").textContent = `이 ${page.length}자 모두 괜찮아요`;
  $("fq-left").textContent = left.length > page.length ? `누르면 다음 ${Math.min(FQ_PAGE, left.length - page.length)}자가 나옵니다.` : "마지막 화면입니다.";
  $("fq-missing").textContent = missing.length ? `자주 쓰는 글자 중 ${missing.length}자(${missing.slice(0, 12).join(" ")}${missing.length > 12 ? " …" : ""})는 직접 쓴 글자도 AI 글자도 없어 글꼴에 빠집니다. 빠진 조각을 더 써서 넣고 AI로 다시 채우세요.` : "";
  document.body.dataset.fqLeft = String(left.length);
}
$("fq-ok").addEventListener("click", async () => {
  const page = fqInfo().left.slice(0, FQ_PAGE);
  if (!page.length) return;
  const recs = page.map((c) => { const g = col.ai.get(c); return { ...g, reviewed: hash(g.png) }; });
  await tx("glyphs", "readwrite", (st) => { for (const r of recs) st.put(r); });
  for (const r of recs) col.ai.set(r.char, r);
  colVersion++;
  renderFreq(); renderHome(); renderMust();
  if (!fqInfo().left.length) $("fq-panel").scrollIntoView({ block: "nearest" });
});
// 6단계 저장 단추 위의 안내
function renderMust() {
  const block = fqBlocking();
  $("pv-must").hidden = !block;
  if (block) $("pv-must-t").textContent = `자주 쓰는 AI 글자 ${fqInfo().left.length}자를 아직 확인하지 않았습니다. 5단계에서 확인해야 저장할 수 있어요.`;
  $("pv-download").disabled = block;
}
$("pv-must-go").addEventListener("click", () => { showTab("review"); $("fq-panel").scrollIntoView({ block: "start" }); });

// ================= 5단계 ④: 모든 글자 한 번에 보기 (최종 검수) =================
// 글꼴에 들어갈 글자(한글 1만 1,172자 + 영문·숫자·기호)를 한 화면에. 보이는 줄만 그려서 1만 자도 가볍다.
// '전체'에서 어디까지 내려 봤는지 기억하고, 끝까지 보면 '최종 검수 끝'을 누를 수 있다.
const av = { filter: "all", list: [], cols: 1, size: 70, raf: 0, all: null, counts: { v: -1 } };
function avAll() {
  if (av.all) return av.all;
  const out = [];
  for (let x = AI_FIRST; x <= AI_LAST; x++) out.push(String.fromCharCode(x));
  for (const c of CHARS) if (!isHangulSyllable(c)) out.push(c);
  return (av.all = out);
}
function avGlyph(c) { return col.byChar.has(c) ? pickedGlyph(c) : col.ai.get(c) || null; }
function avList(f) {
  const all = avAll();
  if (f === "ai") return all.filter((c) => !col.byChar.has(c) && col.ai.has(c));
  if (f === "hand") return all.filter((c) => col.byChar.has(c));
  if (f === "fixed") return all.filter((c) => { const g = avGlyph(c); return g && g.orig; });
  if (f === "missing") return all.filter((c) => !avGlyph(c));
  return all;
}
const avSeen = () => { try { return +localStorage.getItem("avSeen") || 0; } catch { return 0; } };
const avDone = () => { try { return localStorage.getItem("avDone") === "1"; } catch { return false; } };
function renderAllReview() {
  av.list = avList(av.filter);
  avLayout();
}
function avLayout() {
  const sc = $("av-scroll"), w = sc.clientWidth - 12;
  if (w <= 0) return;
  av.cols = Math.max(4, Math.floor(w / 66));
  av.size = Math.floor(w / av.cols);
  $("av-inner").style.height = Math.ceil(av.list.length / av.cols) * av.size + 12 + "px";
  avDraw();
}
function avDraw() {
  av.raf = 0;
  const sc = $("av-scroll"), S = av.size, n = av.list.length;
  const r0 = Math.max(0, Math.floor(sc.scrollTop / S) - 2), r1 = Math.ceil((sc.scrollTop + sc.clientHeight) / S) + 2;
  const tiles = [];
  for (let i = r0 * av.cols; i < Math.min(n, r1 * av.cols); i++) {
    const c = av.list[i], g = avGlyph(c), b = document.createElement("button");
    b.type = "button"; b.dataset.ch = c;
    b.className = "av-tile" + (!g ? " missing" : g.orig ? " fixed" : g.ai ? " ai" : "");
    b.style.cssText = `left:${6 + (i % av.cols) * S + 2}px;top:${6 + Math.floor(i / av.cols) * S + 2}px;width:${S - 4}px;height:${S - 4}px`;
    const nm = document.createElement("span"); nm.textContent = c;
    if (g) { const im = new Image(); im.src = g.png; im.alt = ""; im.loading = "lazy"; b.append(im); b.setAttribute("aria-label", `${c} ${g.ai ? "AI 글자" : "직접 쓴 글자"}, 고치기`); }
    else { b.disabled = true; b.setAttribute("aria-label", `${c} 없음`); }
    b.append(nm);
    tiles.push(b);
  }
  $("av-inner").replaceChildren(...tiles);
  // '전체'를 어디까지 봤는지
  if (av.filter === "all" && n) {
    const last = Math.min(n, Math.ceil((sc.scrollTop + sc.clientHeight) / S) * av.cols);
    if (last > avSeen()) { try { localStorage.setItem("avSeen", String(last)); } catch {} }
  }
  avState();
}
function avState() {
  const total = avAll().length, seen = Math.min(total, avSeen()), done = avDone();
  if (av.counts.v !== colVersion) {
    av.counts = { v: colVersion, ai: 0, hand: 0, miss: 0 };
    for (const c of avAll()) { if (col.byChar.has(c)) av.counts.hand++; else if (col.ai.has(c)) av.counts.ai++; else av.counts.miss++; }
  }
  const counts = av.counts;
  $("av-state").textContent = (done ? "최종 검수를 마쳤습니다. " : `'전체'에서 ${seen.toLocaleString("ko-KR")} / ${total.toLocaleString("ko-KR")}자까지 봤어요 (${Math.floor((seen / total) * 100)}%). `) +
    `직접 쓴 글자 ${counts.hand.toLocaleString("ko-KR")}자 · AI 글자 ${counts.ai.toLocaleString("ko-KR")}자 · 빠진 글자 ${counts.miss.toLocaleString("ko-KR")}자`;
  $("av-done").disabled = done || seen < total;
  $("av-done").textContent = done ? "최종 검수 마침" : "최종 검수 끝";
}
$("av-scroll").addEventListener("scroll", () => { if (!av.raf) av.raf = requestAnimationFrame(avDraw); });
$("av-inner").addEventListener("click", (e) => {
  const b = e.target.closest(".av-tile");
  if (!b || b.disabled) return;
  const c = b.dataset.ch, g = avGlyph(c);
  if (g) openEditor(c, g, null, { after: () => { renderAllReview(); renderFreq(); } });
});
for (const b of document.querySelectorAll("[data-av]")) b.addEventListener("click", () => {
  av.filter = b.dataset.av;
  for (const o of document.querySelectorAll("[data-av]")) o.setAttribute("aria-pressed", String(o === b));
  $("av-scroll").scrollTop = 0;
  renderAllReview();
});
$("av-find").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const c = [...e.target.value.trim()][0];
  let i = c ? av.list.indexOf(c) : -1;
  if (i < 0 && c && av.filter !== "all") { document.querySelector('[data-av="all"]').click(); i = av.list.indexOf(c); }
  if (i < 0) return;
  $("av-scroll").scrollTop = Math.floor(i / av.cols) * av.size;
  avDraw();
  const t = document.querySelector(`.av-tile[data-ch="${CSS.escape(c)}"]`);
  if (t) t.focus({ preventScroll: true });
});
$("av-done").addEventListener("click", () => { try { localStorage.setItem("avDone", "1"); } catch {} avState(); renderHome(); });
window.addEventListener("resize", () => { if (!$("av-scroll").closest("[data-panel]").hidden) avLayout(); });
function renderReviewTab() { renderPieces(); renderFreq(); renderReviewPanel(); renderAllReview(); }

// ================= 이미 모은 글자를 가운데로 =================
// 직접 쓴 글자(후보 모두)의 잉크 상자 가운데를 그림 가운데로 옮긴다. 크기는 그대로.
// 손으로 고친 글자는 그대로 두고, 옮긴 글자는 '처음 자른 모양으로'로 되돌릴 수 있다.
async function centerAll(btn) {
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "모든 글자를 옮길까요? 한 번 더 누르기"; return; }
  btn.dataset.armed = ""; btn.disabled = true;
  const msg = $("center-msg");
  const all = [...col.byChar.values()].flat();
  const out = [];
  let skipped = 0, done = 0;
  for (const g of all) {
    done++;
    if (done % 40 === 0) { msg.textContent = `가운데로 옮기는 중입니다… ${done}/${all.length}`; await new Promise((r) => setTimeout(r)); }
    if (g.orig && !g.centered) { skipped++; continue; }
    const al = await glyphAlpha(g.png), off = centerOffset(al.a, al.s);
    if (!off || (!off[0] && !off[1])) continue;
    const img = new Image(); img.src = g.png; await img.decode();
    const c = document.createElement("canvas"); c.width = c.height = al.s;
    c.getContext("2d").drawImage(img, off[0], off[1]);
    out.push({ ...g, png: c.toDataURL("image/png"), orig: g.orig || g.png, centered: true });
  }
  if (out.length) await tx("glyphs", "readwrite", (st) => { for (const r of out) st.put(r); });
  await loadCollection();
  renderAll();
  btn.disabled = false; btn.textContent = "모인 글자 모두 가운데로 옮기기";
  msg.textContent = `${out.length}개를 가운데로 옮겼습니다.${skipped ? ` 손으로 고친 ${skipped}개는 그대로 두었습니다.` : ""}${all.length - out.length - skipped ? ` ${all.length - out.length - skipped}개는 이미 가운데에 있었습니다.` : ""}`;
  document.body.dataset.centered = String(out.length);
}

// ================= AI로 나머지 한글 만들기 (이 컴퓨터 안에서, ai.js) =================
// 구글 코랩(무료 GPU)에서 AI를 내 글씨로 더 학습시키는 노트북 (ai/make_colab.py가 만들고 build.py가 넣는다)
const COLAB_NB = /*COLAB*/null;
$("ai-colab-save").addEventListener("click", async () => {
  if (!COLAB_NB) return;
  await saveFile("jachwi-finetune-colab.ipynb", COLAB_NB, "application/x-ipynb+json");
  $("ai-colab-msg").textContent = "노트북 파일(jachwi-finetune-colab.ipynb)을 저장했습니다. 코랩에서 파일 → 노트북 업로드로 여세요.";
});
$("ai-colab-backup").addEventListener("click", () => showTab("backup"));
const aiRun = { stopper: null };
// 본보기: 직접 쓴 한글(고른 후보). 만들지 않을 글자: 직접 쓴 글자, 손으로 고친 AI 글자
// 글꼴에는 고른 후보를 쓰지만, AI는 같은 글자를 여러 번 쓴 후보를 모두 보고 조각 모양을 익힌다 (양식을 2부 쓰면 표본이 2배)
function aiInputs() {
  const chars = CHARS.filter((c) => isHangulSyllable(c) && col.byChar.has(c));
  const refs = chars.map((c) => ({ char: c, png: pickedGlyph(c).png }));
  const cands = chars.reduce((n, c) => n + col.byChar.get(c).length, 0);
  const skip = new Set(col.byChar.keys());
  for (const [c, g] of col.ai) if (g.orig) skip.add(c);
  return { refs, skip, cands };
}
// 양식을 몇 부 썼는지: 그 장 글자들의 후보 수 가운데값 (몇 자만 다시 쓴 종이는 거의 영향이 없다)
const COPIES_ENOUGH = 4; // 이만큼부터는 더 써도 AI가 나아지는 효과가 거의 없다 (ai/README.md 표본 시험)
function pageCopies(p) {
  const n = pageCells(p).filter((c) => c && !OPTIONAL.has(c)).map((c) => (col.byChar.get(c) || []).length).sort((a, b) => a - b);
  return n.length ? n[Math.floor(n.length / 2)] : 0;
}
const copiesWritten = () => Math.max(0, ...Array.from({ length: PAGES }, (_, i) => pageCopies(i + 1)));
// AI 본보기: 고른 후보는 늘, 나머지 후보는 검수에서 이상이 없을 때만(점·칸 선 조각이 있으면 뺀다. 확인한 것은 넣는다)
// skip: 5단계 '조각 보기'에서 그 자리 조각을 익힐 때 빼기로 한 것
async function aiTrainRefs() {
  const out = [];
  for (const c of CHARS) {
    if (!isHangulSyllable(c) || !col.byChar.has(c)) continue;
    const pick = pickedGlyph(c), ref = (g) => ({ char: c, png: g.png, id: g.id, skip: g.aiSkip || [] });
    out.push(ref(pick));
    for (const g of col.byChar.get(c)) {
      if (g === pick) continue;
      if (isReviewed(g) || !inspectGlyph(await glyphAlpha(g.png), c, "hand").length) out.push(ref(g));
    }
  }
  return out;
}
const aiWorkers = () => Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
function aiMsg(text, kind) { const m = $("ai-msg"); m.textContent = text; m.dataset.kind = kind || ""; }
let aiPanelSeq = 0;
async function renderAIPanel() {
  const seq = ++aiPanelSeq;
  let rec = null;
  try { rec = await aiModelGet(); } catch {}
  if (seq !== aiPanelSeq) return; // 더 나중에 부른 것이 그린다
  $("ai-model-state").textContent = rec ? (DESKTOP ? "AI 모델 준비됨 (프로그램에 들어 있습니다)" : `AI 모델 준비됨 (${rec.name}, ${Math.round(rec.size / 1e6)}MB). 다음부터는 고르지 않아도 됩니다.`) : "AI 모델 파일이 아직 없습니다. 아래 'AI 모델 파일'에서 처음 한 번만 골라 주세요.";
  $("ai-model-box").hidden = !!(DESKTOP && rec);
  if (!rec) $("ai-model-box").open = true;
  $("ai-model-clear").hidden = !rec;
  const { refs, skip, cands } = aiInputs(), plan = aiPlan(refs.map((r) => r.char), skip);
  const fixed = [...col.ai.values()].filter((g) => g.orig).length;
  $("ai-plan").textContent = !refs.length ? "직접 쓴 한글이 아직 없습니다. 양식을 먼저 채워 주세요."
    : `본보기 ${refs.length}자${cands > refs.length ? `(여러 번 쓴 후보까지 ${cands}개를 모두 봅니다)` : ""}로 ${plan.targets.length.toLocaleString("ko-KR")}자를 만들 수 있습니다.` +
      (plan.lack.length ? ` 아직 없는 조각(${plan.lack.join(" ")})이 들어간 글자는 만들 수 없습니다.` : "") +
      (col.ai.size ? ` 지금 있는 AI 글자는 새로 만든 것으로 바뀝니다${fixed ? ` (손으로 고친 ${fixed}자는 그대로)` : ""}.` : "") +
      (copiesWritten() >= COPIES_ENOUGH ? ` 양식을 ${copiesWritten()}부 썼습니다. ${COPIES_ENOUGH}부부터는 더 써도 AI가 나아지는 효과가 거의 없어요.` : "") +
      " 보통 컴퓨터에서 20~40분쯤 걸리고, 그동안 이 창을 열어 두면 됩니다.";
  $("ai-run").disabled = !rec || !plan.targets.length || !!aiRun.stopper;
}
// ---------- AI 작업실: 만드는 과정을 보여 준다 ----------
// 1) 내 글씨 읽기: 본보기 글자를 하나씩 보여 주며 그 글자의 조각(초성·중성·종성)에 불을 켠다
// 2) 조각 모으기: 조각마다 익힌 모양을 평균 내어 기억으로 만든다
// 3) 새 글자 만들기: "내 글씨의 ㅂ + ㅞ + ㄺ → 뷁"처럼 어떤 조각을 모아 만드는지와, 방금 만든 글자들을 보여 준다
// 글자는 1초에 여러 개씩 나오므로 화면은 0.2초마다 한 번만 고친다
const AI_PART_NAMES = [AI_CHO, AI_JUNG, AI_JONG], AI_PART_TITLES = ["초성", "중성", "받침"];
const aiStudio = {
  timer: null, step: null, chips: null, refFor: null, refByChar: null, learnQ: [], makeQ: [], made: 0, ticks: 0, WALL: 60,
  glyphEl(e) {
    if (e.png) { const im = new Image(); im.src = e.png; im.alt = e.char || ""; return im; }
    const S = Math.round(Math.sqrt(e.gray.length)), c = document.createElement("canvas"); c.width = c.height = S;
    const x = c.getContext("2d"), im = x.createImageData(S, S);
    for (let i = 0; i < S * S; i++) { const g = e.gray[i]; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = g; im.data[i * 4 + 3] = 255; }
    x.putImageData(im, 0, 0);
    return c;
  },
  setStep(step) {
    this.step = step;
    const order = ["learn", "memory", "make"], k = order.indexOf(step);
    for (const li of $("ai-steps").children) { const j = order.indexOf(li.dataset.step); li.dataset.state = step === "done" || j < k ? "done" : j === k ? "on" : ""; }
    document.body.dataset.aiStep = step;
  },
  start(refs) {
    clearInterval(this.timer);
    Object.assign(this, { learnQ: [], makeQ: [], made: 0, ticks: 0, refFor: new Map(), refByChar: new Map(refs.map((r) => [r.char, r])) });
    for (const r of refs) hangulParts(r.char).forEach((v, k) => { if (!this.refFor.has(k + ":" + v)) this.refFor.set(k + ":" + v, r); });
    const box = $("ai-parts");
    box.replaceChildren();
    this.chips = AI_PART_NAMES.map((names, k) => {
      const row = document.createElement("div"); row.className = "ai-part-row";
      const t = document.createElement("span"); t.className = "label"; t.textContent = AI_PART_TITLES[k]; row.append(t);
      const list = [...names].map((n, v) => {
        if (k === 2 && v === 0) return null; // 받침 없음
        const c = document.createElement("span"); c.className = "ai-part"; c.textContent = n; row.append(c); return c;
      });
      box.append(row);
      return list;
    });
    $("ai-wall").replaceChildren(); $("ai-formula").replaceChildren();
    $("ai-made-n").textContent = ""; $("ai-parts-n").textContent = "";
    $("ai-now-label").textContent = "지금 하는 일"; $("ai-now-text").textContent = "AI 모델을 여는 중입니다…";
    this.setStep("learn");
    $("ai-studio").hidden = false;
    this.timer = setInterval(() => this.tick(), 200);
  },
  event(e) {
    if (e.stage === "learn") {
      for (const ch of e.chars) hangulParts(ch).forEach((v, k) => { const c = this.chips[k][v]; if (c) c.dataset.on = "1"; });
      this.learnQ.push(...e.chars);
      const on = this.chips.flat().filter((c) => c && c.dataset.on === "1").length;
      $("ai-parts-n").textContent = `${on} / ${this.chips.flat().filter(Boolean).length}`;
    } else if (e.stage === "memory") {
      this.setStep("memory"); this.learnQ = [];
      $("ai-now-label").textContent = "조각 모으기";
      $("ai-formula").replaceChildren();
      $("ai-now-text").textContent = `내 글씨에서 익힌 조각 모양을 조각마다 하나로 모았습니다. 이제 이 조각들을 짜 맞춰 새 글자를 만듭니다.`;
    } else if (e.stage === "make") {
      if (this.step !== "make") { this.setStep("make"); $("ai-now-label").textContent = "지금 만든 글자"; }
      this.made++;
      this.makeQ.push(e);
      if (this.makeQ.length > 24) this.makeQ.splice(0, this.makeQ.length - 24);
    }
  },
  piece(k, v) {
    const d = document.createElement("div"); d.className = "ai-piece";
    const name = AI_PART_NAMES[k][v], r = this.refFor.get(k + ":" + v);
    if (k === 2 && v === 0) { const n = document.createElement("div"); n.className = "none"; n.textContent = "받침 없음"; d.append(n); return d; }
    if (r) { const im = new Image(); im.src = r.png; im.alt = ""; d.append(im); }
    const b = document.createElement("b"); b.textContent = name;
    const t = document.createElement("span"); t.textContent = r ? `'${r.char}'에서` : "";
    d.append(b, t);
    return d;
  },
  op(t) { const o = document.createElement("span"); o.className = "ai-op"; o.textContent = t; return o; },
  tick() {
    this.ticks++;
    if (this.step === "learn" && this.learnQ.length) {
      // 밀려 있으면 최근 것으로 건너뛴다
      const ch = this.learnQ.length > 3 ? this.learnQ.splice(0, this.learnQ.length).pop() : this.learnQ.shift();
      const r = this.refByChar.get(ch) || null;
      const parts = hangulParts(ch);
      for (const row of this.chips) for (const c of row) if (c) delete c.dataset.now;
      parts.forEach((v, k) => { const c = this.chips[k][v]; if (c) c.dataset.now = "1"; });
      const res = document.createElement("div"); res.className = "ai-piece ai-result";
      if (r) { const im = new Image(); im.src = r.png; im.alt = ch; res.append(im); }
      const b = document.createElement("b"); b.textContent = ch; res.append(b);
      $("ai-formula").replaceChildren(res);
      $("ai-now-label").textContent = "내 글씨 읽기";
      $("ai-now-text").textContent = `'${ch}'에서 ${parts.map((v, k) => (k === 2 && !v ? "" : AI_PART_NAMES[k][v])).filter(Boolean).join(" · ")} 모양을 익히는 중입니다.`;
    }
    if (this.step === "make" && this.makeQ.length) {
      // 방금 만든 글자 벽: 최근 것 몇 개를 더하고, 오래된 것은 뺀다
      const wall = $("ai-wall"), fresh = this.makeQ.splice(0, this.makeQ.length);
      for (const e of fresh.slice(-4)) { const el = this.glyphEl(e); el.title = e.char; wall.prepend(el); }
      while (wall.children.length > this.WALL) wall.lastChild.remove();
      $("ai-made-n").textContent = `(${this.made.toLocaleString("ko-KR")}자)`;
      // 가운데 식은 0.6초에 한 번만 바꿔 눈으로 따라갈 수 있게
      if (this.ticks % 3 === 0 || !$("ai-formula").children.length) {
        const e = fresh[fresh.length - 1], parts = hangulParts(e.char);
        for (const row of this.chips) for (const c of row) if (c) delete c.dataset.now;
        parts.forEach((v, k) => { const c = this.chips[k][v]; if (c) c.dataset.now = "1"; });
        const res = document.createElement("div"); res.className = "ai-piece ai-result";
        const b = document.createElement("b"); b.textContent = e.char;
        res.append(this.glyphEl(e), b);
        const f = [this.piece(0, parts[0]), this.op("+"), this.piece(1, parts[1])];
        if (parts[2]) f.push(this.op("+"), this.piece(2, parts[2]));
        f.push(this.op("→"), res);
        $("ai-formula").replaceChildren(...f);
        $("ai-now-text").textContent = `내 글씨의 ${parts.map((v, k) => (k === 2 && !v ? "" : AI_PART_NAMES[k][v])).filter(Boolean).join(" + ")} 조각 모양을 짜 맞춰 '${e.char}'를 만들었습니다.` +
          (e.gray ? " (처음 600자는 획 굵기를 내 글씨에 맞추기 전의 모습입니다)" : "");
        document.body.dataset.aiNow = e.char;
      }
    }
  },
  stop(res, err) {
    this.tick();
    clearInterval(this.timer); this.timer = null;
    for (const row of this.chips || []) for (const c of row) if (c) delete c.dataset.now;
    if (!err && res && !res.stopped) {
      this.setStep("done");
      $("ai-now-label").textContent = "다 만들었습니다";
      $("ai-now-text").textContent = `모두 ${res.made.toLocaleString("ko-KR")}자를 만들었습니다. 아래는 마지막에 만든 글자들입니다.`;
    } else if (!err) $("ai-now-text").textContent = "멈췄습니다.";
    else $("ai-studio").hidden = true;
  },
};
async function startAI() {
  pcClose(); // 조각 보기가 열려 있으면 닫는다 (일꾼을 함께 쓰지 않게)
  try { localStorage.removeItem("aiReviewDone"); } catch {}
  rv.found = null;
  const { skip } = aiInputs();
  $("ai-run").disabled = true;
  aiMsg("본보기 글자를 고르는 중입니다… (여러 번 쓴 후보도 함께)");
  const refs = await aiTrainRefs();
  const old = new Map(col.ai);
  const stopper = (aiRun.stopper = {});
  $("ai-run").disabled = true; $("ai-stop").hidden = false; $("ai-track").hidden = false; $("ai-model-file").disabled = true;
  document.body.dataset.aiState = "running";
  aiMsg("시작합니다. 이 탭은 닫지 말고 열어 두세요.");
  const save = async (batch) => {
    const now = Date.now();
    await tx("glyphs", "readwrite", (g) => {
      for (const it of batch) {
        const o = old.get(it.char);
        if (o) { if (o.orig) continue; g.delete(o.id); old.delete(it.char); }
        g.add({ char: it.char, png: it.png, page: 0, addedAt: now, ai: true });
      }
    });
  };
  let res = null, err = null;
  try {
    aiStudio.start(refs);
    res = await aiGenerate({ refs, skip, only: window.AI_ONLY || null, workers: window.AI_WORKERS || aiWorkers(), stopper, onSave: save,
      onEvent: (e) => aiStudio.event(e),
      onStatus: (text, frac) => { aiMsg(text); $("ai-bar").style.width = `${Math.round(frac * 100)}%`; } });
  } catch (e) { err = e; }
  aiStudio.stop(res, err);
  aiRun.stopper = null;
  $("ai-stop").hidden = true; $("ai-track").hidden = true; $("ai-model-file").disabled = false;
  await loadCollection();
  renderAll();
  if (err) { aiMsg(`AI 글자를 만들지 못했습니다: ${err.message}. 컴퓨터의 크롬이나 엣지에서 다시 해 보세요.`, "error"); document.body.dataset.aiState = "error"; return; }
  if (res.t) { try { localStorage.setItem("aiT", String(res.t)); } catch {} } // 조각 보기·다시 만들기에서 같은 굵기로
  aiMsg(res.stopped ? `멈췄습니다. 그때까지 만든 ${res.made.toLocaleString("ko-KR")}자는 저장했습니다.`
    : `AI 글자 ${res.made.toLocaleString("ko-KR")}자를 만들었습니다. '글꼴 만들기'에서 파란 밑줄로 확인할 수 있습니다.`, "ok");
  document.body.dataset.aiState = res.stopped ? "stopped" : "done";
}

// ================= 다시 쓸 글자와 종이 받기 =================
function rewriteList() { try { return JSON.parse(localStorage.getItem("rewrite") || "[]").filter((c) => CHARS.includes(c)); } catch { return []; } }
function setRewrite(list) {
  const uniq = CHARS.filter((c) => list.includes(c)); // 양식 순서대로, 겹침 없이
  try { localStorage.setItem("rewrite", JSON.stringify(uniq)); } catch {}
  renderRewrite();
}
// 파일 하나를 사용자에게 건넨다 (claude.ai에서는 저장 확인 창, 파일로 열었을 때는 바로 내려받기)
async function saveFile(filename, data, mime) {
  const downloads = await getDownloads();
  if (downloads) return downloads.save({ filename, data: new Blob([data], { type: mime }) });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: mime }));
  a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const today = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
async function downloadSheet(kind) {
  const msg = kind === "blank" ? $("blank-msg") : $("rw-msg");
  const say = (t, k) => { msg.textContent = t; msg.dataset.kind = k || ""; };
  let active = null, title = "손글씨 모으기 양식", filename = `handwriting-form-${today()}.html`;
  if (kind === "rewrite") {
    const list = rewriteList();
    if (!list.length) return say("다시 쓸 글자가 없습니다. 먼저 글자를 골라 담아 주세요.", "error");
    active = new Set(list.map((c) => CHARS.indexOf(c)));
    title = `다시 쓰기 종이 (${list.length}자)`; filename = `rewrite-sheet-${today()}.html`;
  }
  try {
    await saveFile(filename, sheetDocument(L, active, title), "text/html");
    say(`"${filename}"을 저장했습니다. 이 파일을 열어 A4, 배율 100%로 인쇄해 주세요. 찍은 사진은 '사진 넣기'에 그대로 넣으면 됩니다.`, "ok");
  } catch (e) {
    say(e && e.code === "declined" ? "저장을 취소했습니다." : "이 화면에서는 파일을 저장할 수 없습니다. 컴퓨터 브라우저에서 index.html 파일을 열어 받아 주세요.", e && e.code === "declined" ? "" : "error");
  }
}
function renderRewrite() {
  const list = rewriteList(), box = $("rw-list");
  box.replaceChildren();
  $("rw-count").textContent = list.length;
  for (const ch of list) {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip rw-chip";
    b.textContent = ch + " ×"; b.setAttribute("aria-label", `${ch} 빼기`);
    b.addEventListener("click", () => setRewrite(rewriteList().filter((c) => c !== ch)));
    box.append(b);
  }
  if (!list.length) { const p = document.createElement("p"); p.className = "hint"; p.textContent = "아직 담은 글자가 없습니다."; box.append(p); }
  $("rw-download").disabled = !list.length;
  document.body.dataset.rewrite = list.join("");
  if (detailChar) { const b = $("detail-rewrite"); if (b) b.textContent = list.includes(detailChar) ? "다시 쓸 글자에서 빼기" : "다시 쓸 글자에 담기"; }
}

// ================= 글자 고치기 (그림판처럼 칸 단위로) =================
// 실제 그림은 160x160 캔버스(ed.data) 하나. 화면 캔버스는 그것을 확대해 칸이 보이게 그린다.
const INK = [22, 24, 26];
const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8];
const ed = { ch: null, g: null, tool: "pencil", hist: [], redo: [], drawing: false, last: null, hover: null,
             data: null, orig: null, zoom: 1, pan: null };
let edTool = "pencil";
async function loadImg(src) { const img = new Image(); img.src = src; await img.decode(); return img; }
// AI가 만든 글자 고치기. back: 저장하거나 닫은 뒤 돌아갈 탭
function editAI(ch, back) {
  const g = col.ai.get(ch);
  if (!g) return false;
  openEditor(ch, g, back);
  return true;
}
async function openEditor(ch, g, back = null, opts = {}) {
  const img = await loadImg(g.png);
  const data = document.createElement("canvas");
  data.width = img.naturalWidth; data.height = img.naturalHeight;
  const ctx = data.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  // 겹쳐 보기용: 처음 자른 모양을 옅은 빨강으로 물들여 둔다
  const o = await loadImg(g.orig || g.png), orig = document.createElement("canvas");
  orig.width = data.width; orig.height = data.height;
  const oc = orig.getContext("2d");
  oc.drawImage(o, 0, 0); oc.globalCompositeOperation = "source-in"; oc.fillStyle = "#e0584a"; oc.fillRect(0, 0, orig.width, orig.height);
  Object.assign(ed, { ch, g, back, after: opts.after || null, review: opts.review || null, data, orig, hist: [ctx.getImageData(0, 0, data.width, data.height)], redo: [], drawing: false, moving: null, pan: null, last: null, hover: null, zoom: 1 });
  $("ed-title").textContent = `"${ch}" 고치기${g.ai ? " (AI가 만든 글자)" : ""}`;
  $("ed-reset").hidden = !g.orig;
  rvDecorate(ed.review);
  setTool(edTool);
  $("editor").hidden = false;
  edView(); edMini(); edButtons();
  $("editor").scrollTop = 0; // 지난번에 내려 둔 자리가 아니라 맨 위에서 연다
  $("ed-canvas").focus({ preventScroll: true });
}
function edOpen() { return ed.data && !$("editor").hidden; }
function setTool(t) {
  ed.tool = edTool = t;
  for (const k of ED_TOOLS) $("ed-" + k).setAttribute("aria-pressed", String(k === t));
  $("ed-canvas").dataset.tool = t;
  showEdSize();
  edNote();
}
const ED_TOOLS = ["pencil", "eraser", "pen", "move", "hand"];
// 화면 옮기기는 확대했을 때만 쓸모가 있다
function edNote() { $("ed-note").textContent = ed.tool === "hand" && ed.zoom === 1 ? "화면 옮기기는 확대(+)한 뒤에 쓸 수 있습니다. 글자를 옮기려면 '글자 옮기기'를 고르세요." : ""; }
// 글자 전체를 dx, dy칸 옮긴다 (base: 옮기기 전 그림)
function edShift(base, dx, dy) {
  const ctx = ed.data.getContext("2d");
  ctx.clearRect(0, 0, ed.data.width, ed.data.height);
  ctx.putImageData(base, dx, dy);
}
function edCenter() {
  const c = ed.data, d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, al = new Float32Array(c.width * c.height);
  for (let i = 0; i < al.length; i++) al[i] = d[i * 4 + 3] / 255;
  const off = centerOffset(al, c.width);
  if (off && (off[0] || off[1])) edNudge(off[0], off[1]);
}
function edNudge(dx, dy) {
  const c = ed.data;
  edShift(c.getContext("2d").getImageData(0, 0, c.width, c.height), dx, dy);
  edCommit(); edView();
}
function showEdSize() {
  $("ed-size-val").textContent = ed.tool === "pen" ? `${$("ed-size").value * 2}` : `${$("ed-size").value}칸`;
  // 경도는 펜과 지우개에만 있다 (연필은 늘 칸을 통째로 채운다)
  const v = +$("ed-hard").value;
  $("ed-hard-field").hidden = ed.tool !== "pen" && ed.tool !== "eraser";
  $("ed-hard-val").textContent = `${v}%${v === 100 ? " (또렷하게)" : v <= 30 ? " (아주 부드럽게)" : ""}`;
}
const edHard = () => +$("ed-hard").value / 100;
// 붓 반지름: 펜은 굵기의 절반(굵기 값 × 2가 지름), 부드러운 지우개는 굵기 칸 수가 지름
const edRadius = () => ed.tool === "pen" ? +$("ed-size").value : Math.max(1, +$("ed-size").value / 2);
function edButtons() {
  if (ed.review) { $("rv-ok").disabled = edEdited(); $("rv-ok").title = edEdited() ? "고친 내용이 있습니다. '저장하고 다음'을 누르거나 되돌리세요." : ""; }
  $("ed-undo").disabled = ed.hist.length < 2; $("ed-redo").disabled = !ed.redo.length; $("ed-zoom-val").textContent = `${ed.zoom}배`; edNote(); }
// 화면 캔버스 다시 그리기: 흰 바탕, (겹쳐 보기), 글자, 칸 격자, 가운데 십자, 붓 자리
function edView() {
  if (!ed.data) return;
  const S = ed.data.width, cv = $("ed-canvas"), wrap = $("ed-wrap");
  const css = wrap.clientWidth * ed.zoom, per = css / S;
  cv.style.width = cv.style.height = css + "px";
  const k = Math.max(2, Math.min(12, Math.ceil(per * (window.devicePixelRatio || 1))));
  if (cv.width !== S * k) cv.width = cv.height = S * k;
  const ctx = cv.getContext("2d"), W = S * k;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, W);
  if ($("ed-onion").checked) { ctx.globalAlpha = 0.35; ctx.drawImage(ed.orig, 0, 0, W, W); ctx.globalAlpha = 1; }
  ctx.drawImage(ed.data, 0, 0, W, W);
  ctx.lineWidth = 1;
  if (per >= 6) {
    ctx.strokeStyle = "rgba(0,0,0,.08)"; ctx.beginPath();
    for (let i = 1; i < S; i++) { const v = i * k + 0.5; ctx.moveTo(v, 0); ctx.lineTo(v, W); ctx.moveTo(0, v); ctx.lineTo(W, v); }
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(47,74,122,.35)"; ctx.setLineDash([k * 2, k * 2]); ctx.beginPath();
  ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, W); ctx.moveTo(0, W / 2); ctx.lineTo(W, W / 2); ctx.stroke(); ctx.setLineDash([]);
  if (ed.review) {
    ctx.strokeStyle = "#d23f2c"; ctx.lineWidth = Math.max(2, k / 2); ctx.setLineDash([k * 2, k]);
    for (const it of ed.review) for (const b of it.boxes) ctx.strokeRect((b.x0 - 1.5) * k, (b.y0 - 1.5) * k, (b.x1 - b.x0 + 3) * k, (b.y1 - b.y0 + 3) * k);
    ctx.setLineDash([]); ctx.lineWidth = 1;
  }
  if (ed.hover && ed.tool !== "hand" && ed.tool !== "move") {
    const n = +$("ed-size").value * (ed.tool === "pen" ? 2 : 1);
    ctx.strokeStyle = ed.tool === "eraser" ? "#d23f2c" : "#2f4a7a"; ctx.lineWidth = Math.max(1, k / 4);
    const soft = ed.tool === "pen" || (ed.tool === "eraser" && edHard() < 1);
    if (soft) {
      const R = edRadius(), h = edHard();
      ctx.beginPath(); ctx.arc(ed.hover[0] * k, ed.hover[1] * k, R * k, 0, Math.PI * 2); ctx.stroke();
      // 경도를 낮추면 안쪽 원(진하게 칠해지는 곳)을 점선으로 보여 준다
      if (h < 1) { ctx.setLineDash([k, k]); ctx.beginPath(); ctx.arc(ed.hover[0] * k, ed.hover[1] * k, Math.max(0.5, R * h) * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    } else { const [x, y] = brushAt(ed.hover, n); ctx.strokeRect(x * k, y * k, n * k, n * k); }
  }
}
// 실제 크기 미리보기 (획을 마칠 때마다)
function edMini() { const u = ed.data.toDataURL("image/png"); for (const id of ["ed-mini-l", "ed-mini-m", "ed-mini-s"]) $(id).src = u; }
function edPoint(e) { const cv = $("ed-canvas"), r = cv.getBoundingClientRect(), S = ed.data.width; return [(e.clientX - r.left) * S / r.width, (e.clientY - r.top) * S / r.height]; }
// 굵기 n칸 붓의 왼쪽 위 칸
function brushAt(p, n) { return [Math.floor(p[0]) - Math.floor((n - 1) / 2), Math.floor(p[1]) - Math.floor((n - 1) / 2)]; }
// 부드러운 붓 (경도 100% 아래의 펜, 지우개): 한 번 그을 때마다 칸마다 붓이 닿은 정도(0~1)를 모아 두고
// 긋기 전 그림에 합친다. 같은 곳을 여러 번 지나가도 한 번 그은 것보다 진해지지 않는다.
function edSoftStroke(a, p) {
  const c = ed.data, W = c.width, H = c.height, ctx = c.getContext("2d");
  if (!ed.soft) ed.soft = { base: ctx.getImageData(0, 0, W, H), cov: new Float32Array(W * H) };
  const { base, cov } = ed.soft, R = edRadius(), fall = (1 - edHard()) * R + 1;
  const x0 = Math.max(0, Math.floor(Math.min(a[0], p[0]) - R - 1)), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], p[0]) + R + 1));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], p[1]) - R - 1)), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], p[1]) + R + 1));
  if (x1 < x0 || y1 < y0) return;
  const vx = p[0] - a[0], vy = p[1] - a[1], vv = vx * vx + vy * vy;
  const out = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1), od = out.data, bd = base.data, pen = ed.tool === "pen";
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    // 칸 가운데에서 선분까지 거리
    const cx = x + 0.5, cy = y + 0.5, t = vv ? Math.max(0, Math.min(1, ((cx - a[0]) * vx + (cy - a[1]) * vy) / vv)) : 0;
    const d = Math.hypot(cx - a[0] - t * vx, cy - a[1] - t * vy);
    let v = Math.max(0, Math.min(1, (R + 0.5 - d) / fall));
    v = v * v * (3 - 2 * v); // 가장자리를 매끈하게
    const i = y * W + x;
    if (v > cov[i]) cov[i] = v;
    const ba = bd[i * 4 + 3] / 255, al = pen ? ba + cov[i] * (1 - ba) : ba * (1 - cov[i]);
    const o = ((y - y0) * (x1 - x0 + 1) + (x - x0)) * 4;
    if (pen && cov[i] > 0) { od[o] = INK[0]; od[o + 1] = INK[1]; od[o + 2] = INK[2]; }
    else { od[o] = bd[i * 4]; od[o + 1] = bd[i * 4 + 1]; od[o + 2] = bd[i * 4 + 2]; }
    od[o + 3] = Math.round(al * 255);
  }
  ctx.putImageData(out, x0, y0);
}
function edStroke(p) {
  const ctx = ed.data.getContext("2d");
  if ((ed.tool === "pen" || ed.tool === "eraser") && edHard() < 1) {
    edSoftStroke(ed.last || p, p);
  } else if (ed.tool === "pen") {
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = `rgb(${INK})`; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.lineWidth = +$("ed-size").value * 2;
    ctx.beginPath(); ctx.moveTo(...(ed.last || p)); ctx.lineTo(...p); ctx.stroke();
  } else {
    // 연필과 지우개: 칸을 통째로 채우거나 비운다 (가장자리를 흐리지 않는다)
    const n = +$("ed-size").value, a = ed.last || p;
    let x0 = Math.floor(a[0]), y0 = Math.floor(a[1]);
    const x1 = Math.floor(p[0]), y1 = Math.floor(p[1]);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    ctx.fillStyle = `rgb(${INK})`;
    for (;;) {
      const [bx, by] = brushAt([x0 + 0.5, y0 + 0.5], n);
      if (ed.tool === "eraser") ctx.clearRect(bx, by, n, n); else { ctx.clearRect(bx, by, n, n); ctx.fillRect(bx, by, n, n); }
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  ed.last = p;
  edView();
}
function edCommit() {
  const c = ed.data;
  ed.hist.push(c.getContext("2d").getImageData(0, 0, c.width, c.height));
  if (ed.hist.length > 60) ed.hist.splice(1, 1);
  ed.redo = [];
  edMini(); edButtons();
}
function edEnd() {
  if (ed.pan) { ed.pan = null; return; }
  if (ed.moving) { const moved = ed.moving.dx || ed.moving.dy; ed.moving = null; if (moved) edCommit(); return; }
  if (!ed.drawing) return;
  ed.drawing = false; ed.last = null; ed.soft = null;
  edCommit();
}
function edUndo() {
  if (ed.hist.length < 2) return;
  ed.redo.push(ed.hist.pop());
  ed.data.getContext("2d").putImageData(ed.hist[ed.hist.length - 1], 0, 0);
  edView(); edMini(); edButtons();
}
function edRedo() {
  if (!ed.redo.length) return;
  const im = ed.redo.pop(); ed.hist.push(im);
  ed.data.getContext("2d").putImageData(im, 0, 0);
  edView(); edMini(); edButtons();
}
// 확대: 보고 있던 가운데(또는 fx, fy 비율 위치)를 그대로 두고 배율만 바꾼다
function edZoom(dir, fx = 0.5, fy = 0.5) {
  const i = ZOOMS.indexOf(ed.zoom), z = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + dir))];
  if (z === ed.zoom) return;
  const w = $("ed-wrap"), cw = w.clientWidth, ch = w.clientHeight;
  const ax = (w.scrollLeft + cw * fx) / (cw * ed.zoom), ay = (w.scrollTop + ch * fy) / (ch * ed.zoom);
  ed.zoom = z; edView();
  w.scrollLeft = ax * cw * z - cw * fx; w.scrollTop = ay * ch * z - ch * fy;
  edButtons();
}
async function saveEdit() {
  if (ed.review && (!ed.after || !rv.list[rv.i] || ed.g !== rv.list[rv.i].g)) return; // 검수: 다음 글자가 열리는 중
  const png = ed.data.toDataURL("image/png"), after = ed.after;
  const rec = { ...ed.g, png, orig: ed.g.orig || ed.g.png, centered: false };
  if (after) rec.reviewed = hash(png); // 검수 중에 고친 글자는 확인한 것으로
  if (ed.review) { ed.after = null; await putGlyph(rec); after(rec); return; }
  await tx("glyphs", "readwrite", (g) => g.put(rec));
  await loadCollection();
  ed.after = null;
  closeEditor();
  renderAll();
  if (detailChar && !rec.ai) openDetail(detailChar);
  if (after) after(rec);
}
function closeEditor() {
  $("editor").hidden = true;
  if (ed.review) { ed.review = null; closeReview(); } // 검수 중에 닫으면 검수를 멈춘다 (확인한 글자는 남는다)
  const back = ed.back;
  ed.back = null;
  if (back) showTab(back);
}

// ================= 탭과 시작 =================
function showTab(name) {
  if (!document.querySelector(`[data-panel="${name}"]`)) name = "home";
  for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== name;
  if (name !== "status") closeDetail();
  $("content").scrollTop = 0; window.scrollTo(0, 0);
  if (name === "home") renderHome();
  if (name === "form") renderFormThumb();
  if (name === "preview") refreshPreview();
  if (name === "review") renderReviewTab();
  else if (pc.s && !pc.busy) pcClose(); // 다른 단계로 가면 조각 보기를 닫아 메모리를 비운다
  if (name === "preview") renderMust();
}
function renderAll() { renderStatus(); renderAIPanel(); renderBackupState(); renderRewrite(); renderHome(); renderMust();
  if (!document.querySelector('[data-panel="review"]').hidden) { renderFreq(); renderAllReview(); renderPieces(); } if (items.length) renderBatch(); if (detailChar) { if (col.byChar.has(detailChar)) openDetail(detailChar); else closeDetail(); } }

// ================= 옆 창(후보 고르기)과 가운데 창(고치기) =================
function syncDrawer() {
  const open = !$("detail").hidden;
  $("app").classList.toggle("drawer-open", open);
  for (const c of document.querySelectorAll(".cell.current")) c.classList.remove("current");
  if (open && detailChar) { const c = document.querySelector(`.cell[data-ch="${CSS.escape(detailChar)}"]`); if (c) c.classList.add("current"); }
}
function closeDetail() { $("detail").hidden = true; detailChar = null; syncDrawer(); }
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("editor").hidden) closeEditor(); else if (!$("review").hidden) closeReview(); else if (!$("detail").hidden) closeDetail();
});

// ================= 처음 화면: 다음에 할 일, 진행, 내 글씨로 쓴 문장 =================
const DESKTOP = window.desktop && window.desktop.isDesktop ? window.desktop : null;
// 자취의 기본 문장 (첫 화면과 미리보기)
const HOME_TEXT = "그저 평범한 내 필적, 세상 깊은 곳 영원한 디지털 흔적으로 자취를 남겨 펼쳐줘요.";
function homeText() { try { return localStorage.getItem("homeText") || HOME_TEXT; } catch { return HOME_TEXT; } }
function fontSaved() { try { return localStorage.getItem("fontSaved") === "1"; } catch { return false; } }
// 지금 해야 할 한 가지
function nextStep() {
  const { got, left, choice } = counts();
  if (!col.byChar.size) return { tab: "form", icon: "i-print", title: "양식을 인쇄해 손글씨를 써 주세요", desc: "A4 4장입니다. 4장째(영문)는 쓰지 않아도 됩니다.", btn: "양식 인쇄하러 가기" };
  if (left > 0) {
    let page = 1;
    for (let p = 1; p <= PAGES; p++) { const cs = CHARS.slice((p - 1) * PER_PAGE, p * PER_PAGE).filter((c) => !OPTIONAL.has(c)); if (cs.some((c) => !col.byChar.has(c))) { page = p; break; } }
    return { tab: "add", icon: "i-camera", title: `${page}장 사진을 넣어 주세요`, desc: `꼭 써야 할 글자가 ${left}자 남았어요. 다 쓴 양식을 찍어 넣으면 됩니다. 빠진 글자만 모아 '다시 쓸 종이'로 인쇄할 수도 있어요.`, btn: "사진 넣으러 가기" };
  }
  if (choice > 0) return { tab: "status", filter: "choice", icon: "i-pen", title: `고를 글자 ${choice}자를 골라 주세요`, desc: "같은 글자를 여러 번 쓴 것이 있어요. 가장 마음에 드는 글씨 하나를 고르면 됩니다.", btn: "차례로 고르기" };
  if (!col.ai.size) return { tab: "ai", icon: "i-spark", title: "나머지 한글을 AI로 채워요", desc: "직접 쓴 글씨체로 나머지 한글을 이 컴퓨터 안에서 만듭니다. 20~40분쯤 걸립니다.", btn: "AI로 채우러 가기" };
  const fq = fqInfo().left.length;
  if (fq) return { tab: "review", anchor: "fq-panel", icon: "i-search", title: `자주 쓰는 글자 ${fq}자를 확인해요`, desc: "AI가 만든 글자 중 일상 글에 자주 나오는 것은 꼭 한 번 눈으로 확인해야 글꼴을 저장할 수 있어요. 이상한 것만 눌러 고치고, 나머지는 '모두 괜찮아요'를 누르면 됩니다.", btn: "확인하러 가기" };
  if (!aiReviewDone()) return { tab: "review", anchor: "rv-panel", icon: "i-search", title: "AI 글자 중 이상한 것만 확인해요", desc: "떨어진 점이나 끊긴 획처럼 이상해 보이는 글자만 골라 하나씩 보여 줍니다. 괜찮으면 '이상 없음'만 누르면 됩니다.", btn: "AI 글자 검수하러 가기" };
  if (!avDone() && !fontSaved()) return { tab: "review", anchor: "av-panel", icon: "i-search", title: "모든 글자를 한 번 훑어봐요", desc: "글꼴에 들어갈 1만 1천여 자를 한 화면에서 쭉 내려 보며 마지막으로 검수합니다. 바로 저장해도 됩니다.", btn: "최종 검수하러 가기" };
  return { tab: "preview", icon: "i-font", title: fontSaved() ? "글꼴을 다시 저장할 수 있어요" : "글꼴 파일로 저장해요", desc: "문장을 쳐서 미리 보고, 굵기와 크기를 다듬은 뒤 글꼴 파일(.ttf)로 저장합니다.", btn: "글꼴 만들러 가기" };
}
function stepStates() {
  const { got, left, choice } = counts(), n = nextStep();
  const st = [
    { tab: "form", t: "양식 인쇄", done: col.byChar.size > 0, small: col.byChar.size ? "인쇄해서 썼어요" : "A4 4장",
      desc: "A4 4장(영문 1장은 선택)을 인쇄해 검은 펜으로 칸마다 한 글자씩 씁니다. 2~3부를 쓰면 글꼴에는 마음에 드는 글씨를 고르고, AI는 모두 보고 배웁니다. 4부부터는 효과가 거의 없어요." },
    { tab: "add", t: "사진 넣기", done: left === 0, small: left === 0 ? "필수 글자를 다 모았어요" : `${got} / ${REQUIRED.length}자`,
      desc: "종이 네 모서리의 검은 네모가 모두 나오게 찍어 넣으면, 장 번호를 읽고 칸마다 글씨를 잘라 모읍니다." },
    { tab: "status", t: "글자 다듬기", done: left === 0 && choice === 0, small: choice ? `고를 글자 ${choice}자` : left === 0 ? "고를 글자 없음" : "고르고 고치기",
      desc: "같은 글자를 여러 번 썼다면 하나를 고르고, 점이 묻거나 삐뚤어진 글자는 그림판처럼 칸 단위로 고칩니다." },
    { tab: "ai", t: "AI로 채우기", done: col.ai.size > 0, small: col.ai.size ? `AI 글자 ${col.ai.size.toLocaleString("ko-KR")}자` : "나머지 1만 1천 자",
      desc: "쓰지 않은 한글을 AI가 내 글씨체로 만듭니다. 30분쯤 걸리고, 만드는 과정을 화면으로 볼 수 있어요." },
    { tab: "review", t: "AI 글자 다듬기", done: col.ai.size > 0 && !fqInfo().left.length && aiReviewDone(),
      small: !col.ai.size ? "확인하고 고치기" : fqInfo().left.length ? `자주 쓰는 글자 ${fqInfo().left.length}자 확인` : aiReviewDone() ? (avDone() ? "최종 검수 마침" : "검수 마침") : "이상한 것 확인",
      desc: "AI가 배운 조각을 보고 고친 뒤, 자주 쓰는 글자는 꼭 확인하고(필수), 이상해 보이는 글자와 모든 글자를 차례로 검수합니다." },
    { tab: "preview", t: "글꼴 만들기", done: fontSaved(), small: fontSaved() ? "저장했어요" : "미리 보고 저장",
      desc: "원하는 문장으로 미리 보고 TTF 글꼴 파일로 저장합니다. 파일을 설치하면 어느 프로그램에서나 쓸 수 있어요." },
  ];
  for (const s of st) s.state = s.tab === n.tab ? "next" : s.done ? "done" : "";
  return st;
}
function renderHome() {
  const { got, choice } = counts(), n = nextStep(), steps = stepStates();
  // 왼쪽 막대: 단계마다 끝남/다음 표시와 짧은 설명
  for (const s of steps) {
    const b = $("tab-" + s.tab); b.dataset.state = s.state;
    const sm = $("st-" + s.tab); if (sm) sm.textContent = s.state === "next" ? "지금 할 차례" : s.small;
    b.querySelector(".num").innerHTML = s.done && s.state !== "next" ? '<svg class="ic" style="width:16px;height:16px"><use href="#i-check"/></svg>' : String(steps.indexOf(s) + 1);
  }
  const pct = Math.floor((got / REQUIRED.length) * 100);
  $("home-pct").textContent = pct + "%";
  $("home-got").textContent = `${REQUIRED.length}자 중 ${got}자`;
  $("home-ring").style.strokeDashoffset = String(314.16 * (1 - got / REQUIRED.length));
  $("home-choice").textContent = choice;
  $("home-ai").textContent = col.ai.size.toLocaleString("ko-KR");
  $("home-latin").textContent = `${[...OPTIONAL].filter((c) => col.byChar.has(c)).length}/${OPTIONAL.size}`;
  $("next-title").textContent = n.title;
  $("next-desc").textContent = n.desc;
  $("next-btn").textContent = n.btn;
  $("next-icon").setAttribute("href", "#" + n.icon);
  $("home-title").textContent = !col.byChar.size ? "내 손글씨로 나만의 글꼴을 만들어요" : got === REQUIRED.length && col.ai.size ? "내 글꼴이 거의 다 되었어요" : "내 손글씨가 글꼴이 되어 가는 중이에요";
  const j = $("journey");
  j.replaceChildren(...steps.map((s, i) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "j-step"; b.dataset.state = s.state;
    b.innerHTML = `<span class="num">${s.done && s.state !== "next" ? '<svg class="ic" style="width:15px;height:15px"><use href="#i-check"/></svg>' : i + 1}</span><b></b><small></small><p></p>`;
    b.querySelector("b").textContent = s.t; b.querySelector("small").textContent = s.state === "next" ? "지금 할 차례" : s.small;
    b.querySelector("p").textContent = s.desc;
    b.addEventListener("click", () => showTab(s.tab));
    return b;
  }));
  const hg = $("how-glyph"), mine = col.byChar.has("감") ? pickedGlyph("감") : null;
  if (mine) { const im = new Image(); im.src = mine.png; im.alt = "감 (내 글씨)"; hg.replaceChildren(im); } else hg.textContent = "감";
  if (!document.querySelector('[data-panel="home"]').hidden) renderSpecimen();
}
// 지금 모인 글씨로 쓴 문장 (아직 없는 글자는 회색 기본 글꼴)
let specTimer = 0;
function renderSpecimen() {
  const el = $("home-spec"), text = homeText();
  const draw = () => {
    el.style.fontFamily = pv.family ? `"${pv.family}", var(--font)` : "";
    el.replaceChildren();
    let missing = 0;
    for (const ch of text) {
      if (/\s/.test(ch) || (pv.family && pv.chars.has(ch))) { el.append(document.createTextNode(ch)); continue; }
      const sp = document.createElement("span"); sp.className = "missing"; sp.textContent = ch; el.append(sp); missing++;
    }
    $("home-spec-note").textContent = !col.byChar.size ? "글자를 모으면 이 문장이 내 글씨로 바뀝니다." : missing ? "회색 글자는 아직 모으지 않은 글자입니다." : "모두 내 글씨입니다.";
  };
  draw();
  if (!col.byChar.size && !col.ai.size) return;
  clearTimeout(specTimer);
  specTimer = setTimeout(async () => { await ensureFont(); draw(); }, 50);
}
$("home-spec-edit").addEventListener("click", () => {
  let box = $("home-spec-input");
  if (box) { box.remove(); return; }
  box = document.createElement("textarea"); box.id = "home-spec-input"; box.rows = 2; box.value = homeText();
  box.setAttribute("aria-label", "처음 화면에 보일 문장");
  box.addEventListener("input", () => { try { localStorage.setItem("homeText", box.value || HOME_TEXT); } catch {} renderSpecimen(); });
  $("home-spec").after(box); box.focus();
});
$("next-go").addEventListener("click", () => {
  const n = nextStep();
  showTab(n.tab);
  if (n.filter === "choice") $("go-choice").click();
  if (n.anchor) $(n.anchor).scrollIntoView({ block: "start" });
});
$("brand").addEventListener("click", (e) => { e.preventDefault(); showTab("home"); });

// ================= 양식: 미리보기와 인쇄 =================
function renderFormThumb() {
  const box = $("form-thumb");
  if (!box.firstChild) box.innerHTML = sheetSvg(L, 1, PAGES, null, "손글씨 모으기 양식");
}
async function printForm(kind) {
  if (!DESKTOP) return downloadSheet(kind);
  const msg = kind === "blank" ? $("blank-msg") : $("rw-msg");
  let active = null, title = "손글씨 모으기 양식";
  if (kind === "rewrite") {
    const list = rewriteList();
    if (!list.length) { msg.textContent = "다시 쓸 글자가 없습니다. 먼저 글자를 골라 담아 주세요."; msg.dataset.kind = "error"; return; }
    active = new Set(list.map((c) => CHARS.indexOf(c))); title = `다시 쓰기 종이 (${list.length}자)`;
  }
  msg.textContent = "인쇄 창을 여는 중입니다…"; msg.dataset.kind = "";
  const r = await DESKTOP.printHtml(sheetDocument(L, active, title));
  msg.textContent = r && r.ok ? "인쇄를 보냈습니다. 용지는 A4, 배율은 100%(실제 크기)로 해 주세요." : r && r.canceled ? "인쇄를 취소했습니다." : "인쇄하지 못했습니다. 'PDF로 저장'을 눌러 저장한 뒤 인쇄해 보세요.";
  msg.dataset.kind = r && r.ok ? "ok" : "";
}
$("form-print").addEventListener("click", () => printForm("blank"));
if (DESKTOP) {
  $("blank-download").textContent = "PDF로 저장";
  $("rw-download").lastChild.textContent = "다시 쓸 종이 인쇄";
} else {
  $("form-print-label").textContent = "양식 받기 (인쇄용 파일)";
  $("blank-download").hidden = true;
}

// ================= 사진을 창에 끌어다 놓기 =================
let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
window.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; document.body.classList.add("dragging"); });
window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove("dragging"); });
window.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging");
  const fs = [...e.dataTransfer.files];
  const json = fs.find((f) => /\.json$/i.test(f.name)), imgs = fs.filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|heic|webp)$/i.test(f.name));
  if (json && !imgs.length) { showTab("backup"); loadBackup(json); return; }
  if (!imgs.length) return;
  showTab("add");
  setStatus(`사진 ${imgs.length}장을 받았습니다. 처리를 시작합니다…`);
  processFiles(imgs, false);
});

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
$("pv-text").addEventListener("input", schedulePreview);
$("pv-use-ai").addEventListener("change", () => { refreshPreview(); renderMust(); });
const showWeight = () => { $("pv-weight-val").textContent = $("pv-weight").value + "%"; $("pv-weight").disabled = !$("pv-even").checked; };
showWeight();
$("pv-even").addEventListener("change", () => { showWeight(); refreshPreview(); });
$("pv-weight").addEventListener("input", () => { showWeight(); clearTimeout(pvTimer); pvTimer = setTimeout(refreshPreview, 300); });
const showSizeEven = () => { $("pv-size-even-val").textContent = $("pv-size-even").value + "%"; };
showSizeEven();
$("pv-size-even").addEventListener("input", () => { showSizeEven(); clearTimeout(pvTimer); pvTimer = setTimeout(refreshPreview, 300); });
$("pv-prop").addEventListener("change", refreshPreview);
$("pv-hard").addEventListener("click", () => { $("pv-text").value = "뺄 를 꽐 뷁 쀍 똠 햏 읽 닭 앉 없 짧 넓 흙 뚫 괜 췌 뭘\n뺄셈을 틀리지 말고 꽐꽐 흐르는 물처럼"; schedulePreview(); });
const showSmooth = () => { $("pv-smooth-val").textContent = +$("pv-smooth").value ? $("pv-smooth").value + "%" : "끔"; };
showSmooth();
$("pv-smooth").addEventListener("input", () => { showSmooth(); clearTimeout(pvTimer); pvTimer = setTimeout(refreshPreview, 300); });
$("pv-mark-ai").addEventListener("change", renderPreview);
$("ai-clear").addEventListener("click", (e) => clearAI(e.currentTarget));
$("pv-size").addEventListener("input", () => { showPvSize(); renderPreview(); });
$("pv-download").addEventListener("click", downloadFont);
$("rw-download").addEventListener("click", () => printForm("rewrite"));
$("blank-download").addEventListener("click", async () => {
  if (!DESKTOP) return downloadSheet("blank");
  const msg = $("blank-msg");
  const r = await DESKTOP.savePdf(sheetDocument(L, null, "손글씨 모으기 양식"), `handwriting-form-${today()}.pdf`);
  msg.textContent = r && r.ok ? `PDF를 저장했습니다: ${r.path}` : r && r.canceled ? "저장을 취소했습니다." : "PDF를 저장하지 못했습니다.";
  msg.dataset.kind = r && r.ok ? "ok" : "";
});
$("rw-missing").addEventListener("click", () => setRewrite([...rewriteList(), ...REQUIRED.filter((c) => !col.byChar.has(c))]));
$("rw-clear").addEventListener("click", () => setRewrite([]));
$("detail-rewrite").addEventListener("click", () => {
  const l = rewriteList();
  setRewrite(l.includes(detailChar) ? l.filter((c) => c !== detailChar) : [...l, detailChar]);
});
for (const t of ED_TOOLS) $("ed-" + t).addEventListener("click", () => { setTool(t); edView(); });
$("ed-center").addEventListener("click", edCenter);
for (const [id, dx, dy] of [["left", -1, 0], ["right", 1, 0], ["up", 0, -1], ["down", 0, 1]]) $("ed-" + id).addEventListener("click", () => edNudge(dx, dy));
$("ed-size").addEventListener("input", () => { showEdSize(); edView(); });
$("ed-hard").addEventListener("input", () => { showEdSize(); edView(); });
$("ed-onion").addEventListener("change", edView);
$("ed-zoom-in").addEventListener("click", () => edZoom(1));
$("ed-zoom-out").addEventListener("click", () => edZoom(-1));
$("ed-undo").addEventListener("click", edUndo);
$("ed-redo").addEventListener("click", edRedo);
$("ed-reset").addEventListener("click", async () => {
  if (!ed.g || !ed.g.orig) return;
  const img = await loadImg(ed.g.orig), c = ed.data, ctx = c.getContext("2d");
  ctx.globalCompositeOperation = "source-over"; ctx.clearRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0);
  edCommit(); edView();
});
$("ed-save").addEventListener("click", saveEdit);
$("ed-cancel").addEventListener("click", closeEditor);
// 글자를 적어 AI 글자 찾아 고치기
function aiEditGo() {
  const ch = [...$("ai-edit-char").value.trim()][0] || "", msg = $("ai-edit-msg");
  msg.textContent = "";
  if (!ch) { msg.textContent = "고칠 글자를 하나 적어 주세요."; return; }
  if (col.byChar.has(ch)) { msg.textContent = `"${ch}"는 직접 쓴 글자입니다. 아래 모인 글자에서 눌러 고쳐 주세요.`; openDetail(ch); return; }
  if (!editAI(ch)) msg.textContent = `"${ch}"는 AI가 만든 글자에 없습니다.`;
}
$("ai-edit-go").addEventListener("click", aiEditGo);
$("ai-model-file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  aiMsg("모델 파일을 넣는 중입니다…");
  try { await aiModelSave(f); aiMsg("모델 파일을 넣었습니다. 이제 'AI 글자 만들기 시작'을 누르세요.", "ok"); }
  catch (err) { aiMsg(`이 파일은 쓸 수 없습니다: ${err.message}. handwriting-ai-model.bin 파일을 골라 주세요.`, "error"); }
  renderAIPanel();
});
$("ai-model-clear").addEventListener("click", async () => { await aiModelClear(); aiMsg("모델 파일을 지웠습니다."); renderAIPanel(); });
$("ai-run").addEventListener("click", startAI);
$("center-all").addEventListener("click", (e) => centerAll(e.currentTarget));
$("ai-stop").addEventListener("click", () => {
  const st = aiRun.stopper;
  if (!st) return;
  aiMsg("멈추는 중입니다…");
  st.stopped = true;
  if (st.stop) st.stop();
});
$("ai-edit-char").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); aiEditGo(); } });
$("ed-canvas").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  $("editor").scrollTop = 0; // 지난번에 내려 둔 자리가 아니라 맨 위에서 연다
  $("ed-canvas").focus({ preventScroll: true }); // 화살표 키가 편집 창에 오도록
  $("ed-canvas").setPointerCapture(e.pointerId);
  // 이동 도구나 마우스 가운데 단추: 확대한 화면을 끌어서 옮긴다
  if (ed.tool === "hand" || e.button === 1) { const w = $("ed-wrap"); ed.pan = [e.clientX, e.clientY, w.scrollLeft, w.scrollTop]; return; }
  if (e.button !== 0) return;
  if (ed.tool === "move") {
    const c = ed.data;
    ed.moving = { start: edPoint(e), base: c.getContext("2d").getImageData(0, 0, c.width, c.height), dx: 0, dy: 0 };
    return;
  }
  ed.drawing = true; ed.last = null; ed.soft = null; edStroke(edPoint(e));
});
$("ed-canvas").addEventListener("pointermove", (e) => {
  if (ed.pan) { const w = $("ed-wrap"); w.scrollLeft = ed.pan[2] - (e.clientX - ed.pan[0]); w.scrollTop = ed.pan[3] - (e.clientY - ed.pan[1]); return; }
  if (ed.moving) {
    const p = edPoint(e), m = ed.moving;
    const dx = Math.round(p[0] - m.start[0]), dy = Math.round(p[1] - m.start[1]);
    if (dx !== m.dx || dy !== m.dy) { m.dx = dx; m.dy = dy; edShift(m.base, dx, dy); edView(); }
    return;
  }
  if (ed.drawing) { ed.hover = e.pointerType === "mouse" ? edPoint(e) : null; edStroke(edPoint(e)); return; }
  if (e.pointerType === "mouse") { ed.hover = edPoint(e); edView(); }
});
$("ed-canvas").addEventListener("pointerleave", () => { if (!ed.drawing && ed.hover) { ed.hover = null; edView(); } });
["pointerup", "pointercancel"].forEach((t) => $("ed-canvas").addEventListener(t, edEnd));
$("ed-wrap").addEventListener("wheel", (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  const r = $("ed-wrap").getBoundingClientRect();
  edZoom(e.deltaY < 0 ? 1 : -1, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
}, { passive: false });
window.addEventListener("resize", () => { if (edOpen()) edView(); });
document.addEventListener("keydown", (e) => {
  if (!edOpen() || /^(TEXTAREA|SELECT)$/.test(e.target.tagName) || (e.target.tagName === "INPUT" && e.target.type !== "range" && e.target.type !== "checkbox")) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod && k === "z") { e.preventDefault(); e.shiftKey ? edRedo() : edUndo(); }
  else if (mod && k === "y") { e.preventDefault(); edRedo(); }
  else if (mod) return;
  else if (ed.review && k === "enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); edEdited() ? saveEdit() : rvOk(); }
  else if (ed.review && k === "d") { e.preventDefault(); rvErase(); }
  else if (k === "+" || k === "=") edZoom(1);
  else if (k === "-") edZoom(-1);
  else if ({ b: 1, e: 1, p: 1, m: 1, h: 1 }[k]) { setTool({ b: "pencil", e: "eraser", p: "pen", m: "move", h: "hand" }[k]); edView(); }
  else if (e.key.startsWith("Arrow") && e.target.type !== "range" && $("editor").contains(e.target)) {
    e.preventDefault();
    edNudge(e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0);
  }
});
$("save-cuts").addEventListener("click", saveBatch);
$("backup-save").addEventListener("click", saveBackup);
$("reset-all").addEventListener("click", resetAll);
$("reset-cancel").addEventListener("click", resetDisarm);
$("backup-file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) loadBackup(f); e.target.value = ""; });
$("detail-next").addEventListener("click", () => { const c = nextChoice(detailChar); if (c) openDetail(c); });
try { $("detail-auto").checked = localStorage.getItem("detailAuto") !== "0"; } catch {}
$("detail-auto").addEventListener("change", () => { try { localStorage.setItem("detailAuto", $("detail-auto").checked ? "1" : "0"); } catch {} });
// 후보 창이 열려 있을 때 숫자 키로 고르기
document.addEventListener("keydown", (e) => {
  if ($("detail").hidden || edOpen() || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (!/^[1-9]$/.test(e.key)) return;
  const b = document.querySelectorAll("#detail-list .cand")[+e.key - 1];
  const use = b && b.querySelector("button");
  if (use && !use.disabled) { e.preventDefault(); use.click(); }
});
$("detail-close").addEventListener("click", closeDetail);
for (const b of document.querySelectorAll("[data-tab]")) b.addEventListener("click", () => showTab(b.dataset.tab));
for (const b of document.querySelectorAll("[data-filter]")) b.addEventListener("click", () => {
  filter = b.dataset.filter;
  for (const o of document.querySelectorAll("[data-filter]")) o.setAttribute("aria-pressed", String(o === b));
  renderStatus();
});
$("go-choice").addEventListener("click", () => {
  document.querySelector('[data-filter="choice"]').click();
  const c = CHARS.find(needsChoice);
  if (c) openDetail(c);
});
$("go-backup").addEventListener("click", () => showTab("backup"));

(async () => {
  try { await loadCollection(); }
  catch { $("store-error").hidden = false; }
  $("brand-logo").src = BRAND_LOGO.src;
  // 프로그램(데스크톱)으로 열었으면 들어 있는 AI 모델을 처음 한 번 넣어 둔다
  if (DESKTOP) {
    try {
      if (!(await aiModelGet())) { const buf = await DESKTOP.readModel(); if (buf) await aiModelSave(new File([buf], "handwriting-ai-model.bin")); }
    } catch {}
  }
  renderStatus(); renderBackupState(); renderRewrite(); renderAIPanel();
  // 켤 때는 늘 첫 화면(소개와 다음 할 일)부터 보여 준다
  showTab("home");
  document.body.dataset.ready = "1";
})();
