// 나머지 한글을 이 컴퓨터 안에서 AI로 만든다 (DM-Font, NAVER Clova, MIT 라이선스).
// 모델 파일(handwriting-ai-model.bin, ai/build_web_model.py로 만듦)에 ONNX Runtime Web과 모델이 함께 들어 있다.
// 인터넷에서 아무것도 받지 않고, 손글씨도 밖으로 보내지 않는다.
// 순서는 ai/generate.py와 같다.
//  1) 직접 쓴 한글을 모델 입력(128x128)으로 바꿔 enc에 넣고, 초성·중성·종성 조각별 특징을 평균 낸다
//  2) 조각마다 붙는 고정 특징을 더한다
//  3) 만들 글자의 조각 특징 3개를 dec에 넣어 글자 그림을 얻는다
//  4) 직접 쓴 글자와 획 굵기가 비슷해지는 밝기 기준을 골라 투명 바탕 PNG로 바꾼다
"use strict";

const AI_SIZE = 128, AI_FIRST = 0xac00, AI_LAST = 0xd7a3;
const AI_N = [19, 21, 28], AI_BASE = [0, 19, 40], AI_ADDRS = 68;
const AI_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ", AI_JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const AI_JONG = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
const isHangulSyllable = (c) => c.length === 1 && c.charCodeAt(0) >= AI_FIRST && c.charCodeAt(0) <= AI_LAST;
function hangulParts(c) {
  const k = c.charCodeAt(0) - AI_FIRST;
  return [Math.floor(k / 588), Math.floor(k / 28) % 21, k % 28];
}

// ---------- 모델 파일 ----------
// 한 번 고르면 이 브라우저의 따로 된 저장소에 넣어 두고 다시 쓴다
const AI_DB = "handwriting-ai-model";
function aiDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(AI_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function aiDbDo(mode, fn) {
  const db = await aiDb();
  return new Promise((res, rej) => {
    const t = db.transaction("files", mode), s = t.objectStore("files");
    const r = fn(s);
    t.oncomplete = () => { db.close(); res(r && r.result); };
    t.onerror = () => { db.close(); rej(t.error); };
    t.onabort = () => { db.close(); rej(t.error || new Error("저장 공간이 모자랍니다")); };
  });
}
async function aiReadHeader(blob) {
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (new TextDecoder().decode(head.slice(0, 8)) !== "HWAIMDL1") throw new Error("모델 파일이 아닙니다");
  const n = new DataView(head.buffer).getUint32(8, true);
  const h = JSON.parse(new TextDecoder().decode(await blob.slice(12, 12 + n).arrayBuffer()));
  if (h.format !== "handwriting-ai-model" || h.version !== 1) throw new Error("이 화면이 모르는 모델 파일입니다");
  h.dataStart = 12 + n;
  return h;
}
async function aiModelSave(file) {
  const header = await aiReadHeader(file);
  const rec = { blob: file, name: file.name, size: file.size, savedAt: Date.now(), createdAt: header.createdAt };
  await aiDbDo("readwrite", (s) => s.put(rec, "model"));
  return rec;
}
const aiModelGet = () => aiDbDo("readonly", (s) => s.get("model"));
const aiModelClear = () => aiDbDo("readwrite", (s) => s.delete("model"));

async function gunzip(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

// ---------- 일꾼(Web Worker): 모델을 돌린다 ----------
// 브라우저가 한 일꾼에 CPU 하나만 쓰게 하므로, 일꾼 여럿에 글자를 나눠 맡긴다
function aiWorkerMain() {
  const MS = 256 * 16 * 16, KS = 128 * 32 * 32, IMG = 128 * 128;
  let ort = null, sess = {}, mem = null, skip = null; // sess: enc(글자 → 조각 특징), dec(조각 특징 → 글자)
  const f16 = new Float32Array(65536);
  for (let h = 0; h < 65536; h++) {
    const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
    f16[h] = s * (e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15));
  }
  async function gunzip(buf) { return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(); }
  // 줄여 담은 가중치를 원래 크기(32비트)로 되돌린다
  function unpack(packed, tensors, size) {
    const out = new Float32Array(size / 4);
    for (const t of tensors) {
      const dst = t.dst / 4;
      if (t.kind === "f16") {
        const h = new Uint16Array(packed.slice(t.off, t.off + t.len));
        for (let i = 0; i < t.n; i++) out[dst + i] = f16[h[i]];
      } else if (t.kind === "i8") {
        const groups = Math.ceil(t.n / 32);
        const sc = new Float32Array(packed.slice(t.off, t.off + groups * 4));
        const q = new Int8Array(packed, t.off + groups * 4, t.n);
        for (let i = 0; i < t.n; i++) out[dst + i] = q[i] * sc[i >> 5];
      } else out.set(new Float32Array(packed.slice(t.off, t.off + t.len)), dst);
    }
    return out;
  }
  // 모델 출력 한 장(-1~1, 흰 바탕 검은 글씨) → 밝기(0~255)
  const toGray = (o, k) => { const g = new Uint8Array(IMG); for (let i = 0; i < IMG; i++) { const v = (o[k + i] + 1) / 2; g[i] = Math.round(Math.min(1, Math.max(0, v)) * 255); } return g; };
  let canvas = null;
  function toPng(gray, t) {
    if (!canvas) canvas = new OffscreenCanvas(128, 128);
    const ctx = canvas.getContext("2d"), im = ctx.createImageData(128, 128);
    for (let i = 0; i < IMG; i++) {
      const ink = Math.min(1, Math.max(0, (t + 0.1 - gray[i] / 255) / 0.2));
      im.data[i * 4] = 22; im.data[i * 4 + 1] = 24; im.data[i * 4 + 2] = 26; im.data[i * 4 + 3] = Math.round(ink * 255);
    }
    ctx.putImageData(im, 0, 0);
    return canvas.convertToBlob({ type: "image/png" }).then((b) => new FileReaderSync().readAsDataURL(b));
  }
  const jobs = {
    async init(m) {
      if (!ort) {
        importScripts(URL.createObjectURL(new Blob([m.js], { type: "text/javascript" })));
        ort = self.ort;
        ort.env.wasm.wasmBinary = m.wasm;
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.proxy = false;
      }
      for (const k of [...(m.drop || []), m.name]) if (sess[k]) { await sess[k].release(); delete sess[k]; }
      const graph = new Uint8Array(await gunzip(m.graph));
      const w = unpack(m.packed, m.tensors, m.size);
      sess[m.name] = await ort.InferenceSession.create(graph, { executionProviders: ["wasm"], externalData: [{ path: "w.bin", data: new Uint8Array(w.buffer) }] });
      return {};
    },
    // 직접 쓴 글자들 → 조각 주소별 특징 합계 (주소가 -1이면 그 조각은 익히지 않는다)
    async encode(m) {
      const n = m.addrs.length / 3, cs = new Float32Array(68 * MS), ks = new Float32Array(68 * KS), cnt = new Int32Array(68);
      for (let i = 0; i < n; i += 4) {
        const b = Math.min(4, n - i);
        const out = await sess.enc.run({ img: new ort.Tensor("float32", m.imgs.subarray(i * IMG, (i + b) * IMG), [b, 1, 128, 128]) });
        const c = out.comp.data, k = out.skip.data;
        for (let j = 0; j < b; j++) for (let p = 0; p < 3; p++) {
          const a = m.addrs[(i + j) * 3 + p], co = (j * 3 + p) * MS, ko = (j * 3 + p) * KS;
          if (a < 0) continue;
          cnt[a]++;
          for (let x = 0; x < MS; x++) cs[a * MS + x] += c[co + x];
          for (let x = 0; x < KS; x++) ks[a * KS + x] += k[ko + x];
        }
        postMessage({ type: "part", n: b });
      }
      return { result: { cs, ks, cnt }, transfer: [cs.buffer, ks.buffer, cnt.buffer] };
    },
    // 글자 몇 개의 조각 특징을 하나씩 (조각 보기에서 본보기 하나를 빼거나 넣을 때)
    async encodeEach(m) {
      const n = m.imgs.length / IMG, comp = new Float32Array(n * 3 * MS), sk = new Float32Array(n * 3 * KS);
      for (let i = 0; i < n; i += 4) {
        const b = Math.min(4, n - i);
        const out = await sess.enc.run({ img: new ort.Tensor("float32", m.imgs.subarray(i * IMG, (i + b) * IMG), [b, 1, 128, 128]) });
        comp.set(out.comp.data, i * 3 * MS); sk.set(out.skip.data, i * 3 * KS);
      }
      return { result: { comp, skip: sk }, transfer: [comp.buffer, sk.buffer] };
    },
    async memory(m) { mem = m.mem; skip = m.skip; return {}; },
    // 조각 하나의 기억만 바꾼다
    async memSet(m) { mem.set(m.m, m.a * MS); skip.set(m.s, m.a * KS); return {}; },
    // 조각 주소 3개씩 → 글자 그림. t가 있으면 PNG, 없으면 밝기 배열
    async decode(m) {
      const n = m.addrs.length / 3;
      for (let i = 0; i < n; i += 4) {
        const b = Math.min(4, n - i), comp = new Float32Array(b * 3 * MS), sk = new Float32Array(b * 3 * KS);
        for (let j = 0; j < b; j++) for (let p = 0; p < 3; p++) {
          const a = m.addrs[(i + j) * 3 + p];
          comp.set(mem.subarray(a * MS, (a + 1) * MS), (j * 3 + p) * MS);
          sk.set(skip.subarray(a * KS, (a + 1) * KS), (j * 3 + p) * KS);
        }
        const out = await sess.dec.run({ comp: new ort.Tensor("float32", comp, [b, 3, 256, 16, 16]), skip: new ort.Tensor("float32", sk, [b, 3, 128, 32, 32]) });
        const items = [];
        for (let j = 0; j < b; j++) {
          const gray = toGray(out.out.data, j * IMG);
          items.push(m.t == null ? { i: i + j, gray } : { i: i + j, png: await toPng(gray, m.t) });
        }
        postMessage({ type: "part", items });
      }
      return {};
    },
  };
  onmessage = async (e) => {
    try {
      const r = await jobs[e.data.job](e.data);
      postMessage({ type: "done", result: r.result }, r.transfer || []);
    } catch (err) {
      postMessage({ type: "error", message: String((err && err.message) || err) });
    }
  };
}

function aiWorker() {
  const src = `(${aiWorkerMain.toString()})()`;
  return new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
}
// 멈추기를 누르면 일꾼을 끝내고, 기다리던 일도 모두 끝낸다
const aiPending = new Set();
function aiCall(w, msg, transfer, onPart) {
  return new Promise((resolve, reject) => {
    aiPending.add(reject);
    const done = (f, v) => { aiPending.delete(reject); f(v); };
    w.onmessage = (e) => {
      const d = e.data;
      if (d.type === "part") { if (onPart) onPart(d); }
      else if (d.type === "done") done(resolve, d.result);
      else done(reject, new Error(d.message));
    };
    w.onerror = (e) => done(reject, new Error(e.message || "일꾼 오류"));
    w.postMessage(msg, transfer || []);
  });
}

// ---------- 직접 쓴 글자 → 모델 입력 ----------
function aiInkBox(a, s) {
  let x0 = s, y0 = s, x1 = -1, y1 = -1;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (a[y * s + x] > 0.1) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
// PIL의 BILINEAR 줄이기와 같은 방식 (줄일 때는 줄이는 비율만큼 넓게 평균)
function resampleCoeffs(inSize, outSize) {
  const scale = inSize / outSize, fs = Math.max(scale, 1), support = fs, list = [];
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let xmin = Math.trunc(center - support + 0.5); if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5); if (xmax > inSize) xmax = inSize;
    const w = [];
    let ww = 0;
    for (let x = xmin; x < xmax; x++) { const d = Math.abs((x - center + 0.5) / fs); const v = d < 1 ? 1 - d : 0; w.push(v); ww += v; }
    list.push({ xmin, w: w.map((v) => (ww ? v / ww : 0)) });
  }
  return list;
}
function resizeGray(src, side, out) {
  const co = resampleCoeffs(side, out), tmp = new Float32Array(side * out), res = new Uint8Array(out * out);
  for (let y = 0; y < side; y++) for (let x = 0; x < out; x++) {
    const { xmin, w } = co[x];
    let v = 0;
    for (let k = 0; k < w.length; k++) v += src[y * side + xmin + k] * w[k];
    tmp[y * out + x] = Math.min(255, Math.max(0, Math.round(v)));
  }
  for (let y = 0; y < out; y++) {
    const { xmin, w } = co[y];
    for (let x = 0; x < out; x++) {
      let v = 0;
      for (let k = 0; k < w.length; k++) v += tmp[(xmin + k) * out + x] * w[k];
      res[y * out + x] = Math.min(255, Math.max(0, Math.round(v)));
    }
  }
  return res;
}
// 잉크 상자를 정사각형 가운데에 두고 128로 줄인 흰 바탕 검은 글씨, -1~1
function toModelImage(al, box, canvas) {
  const side = Math.max(canvas, box.w, box.h), pad = new Uint8Array(side * side).fill(255);
  const oy = Math.floor((side - box.h) / 2), ox = Math.floor((side - box.w) / 2);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const ink = al.a[(box.y0 + y) * al.s + box.x0 + x];
    pad[(oy + y) * side + ox + x] = Math.floor((1 - ink) * 255 + 1e-4);
  }
  const g = resizeGray(pad, side, AI_SIZE), out = new Float32Array(AI_SIZE * AI_SIZE);
  for (let i = 0; i < out.length; i++) out[i] = (g[i] / 255 - 0.5) / 0.5;
  return out;
}
// 글자 자신의 테두리 상자 안에서 잉크가 차지하는 비율 (획 굵기 척도)
function boxFill(dark, S) {
  let x0 = S, y0 = S, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (dark(y * S + x)) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? 0 : n / ((x1 - x0 + 1) * (y1 - y0 + 1));
}
const median = (v) => { const s = [...v].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };


// ---------- 본보기와 조각 기억 ----------
const AI_MS = 256 * 16 * 16, AI_KS = 128 * 32 * 32, AI_IMG = AI_SIZE * AI_SIZE;
// 조각 주소(0~67) → [자리(0 초성, 1 중성, 2 받침), 그 자리의 번호]
const aiSlot = (a) => { const p = a < AI_BASE[1] ? 0 : a < AI_BASE[2] ? 1 : 2; return [p, a - AI_BASE[p]]; };
// 본보기 글자들 → 모델 입력. refs: [{char, png, skip?}] skip: 그 자리(0~2)의 조각을 익힐 때는 이 본보기를 빼라는 뜻
async function aiPrepare(refs) {
  const items = [];
  for (const r of refs) {
    const al = await glyphAlpha(r.png), box = aiInkBox(al.a, al.s);
    if (box) items.push({ char: r.char, ref: r, skip: new Set(r.skip || []), al, box });
  }
  if (!items.length) throw new Error("직접 쓴 한글이 없습니다");
  const sides = items.map((it) => Math.max(it.box.w, it.box.h)).sort((a, b) => a - b);
  const canvas = sides[Math.floor(sides.length * 0.9)];
  return { items, canvas, imgs: items.map((it) => toModelImage(it.al, it.box, canvas)) };
}
// 본보기 하나의 조각 주소 3개 (뺀 자리는 -1)
const aiItemAddrs = (it) => hangulParts(it.char).map((v, p) => (it.skip.has(p) ? -1 : AI_BASE[p] + v));

// 본보기 글자(문자열 또는 {char, skip})와 만들 수 있는 글자 목록
function aiPlan(refChars, skip) {
  const have = [new Set(), new Set(), new Set()];
  for (const r of refChars) {
    const c = typeof r === "string" ? r : r.char, sk = new Set(typeof r === "string" ? [] : r.skip || []);
    hangulParts(c).forEach((v, k) => { if (!sk.has(k)) have[k].add(v); });
  }
  const lack = [];
  AI_N.forEach((n, k) => { for (let i = 0; i < n; i++) if (!have[k].has(i)) lack.push([AI_CHO, AI_JUNG, AI_JONG][k][i] + (k === 0 ? "(초성)" : k === 2 ? "(받침)" : "")); });
  const targets = [];
  for (let x = AI_FIRST; x <= AI_LAST; x++) {
    const c = String.fromCharCode(x);
    if (skip.has(c)) continue;
    if (hangulParts(c).every((v, k) => have[k].has(v))) targets.push(c);
  }
  return { targets, lack };
}

// 모델 파일을 열고 일꾼 n개를 준비한다 (브라우저는 일꾼 하나에 CPU 하나만 쓰게 하므로 여럿에 나눠 맡긴다)
async function aiOpen(n) {
  const rec = await aiModelGet();
  if (!rec) throw new Error("AI 모델 파일을 먼저 골라 주세요");
  const blob = rec.blob, h = await aiReadHeader(blob);
  const part = (o) => blob.slice(h.dataStart + o.off, h.dataStart + o.off + o.len).arrayBuffer();
  const [js, wasmGz] = await Promise.all([part(h.ort.js), part(h.ort.wasm)]);
  const wasm = await gunzip(wasmGz);
  const section = async (g) => {
    const start = Math.min(g.graph.off, ...g.tensors.map((t) => t.off)), end = g.graph.off + g.graph.len;
    const buf = await blob.slice(h.dataStart + start, h.dataStart + end).arrayBuffer();
    return { graph: buf.slice(g.graph.off - start, end - start), packed: buf, tensors: g.tensors.map((t) => ({ ...t, off: t.off - start })), size: g.size };
  };
  const pool = Array.from({ length: n }, aiWorker);
  return {
    h, part, pool,
    // name: "enc" 또는 "dec". drop: 더 쓰지 않을 것 (메모리를 비운다)
    init: async (name, g, drop) => { const s = await section(g); await Promise.all(pool.map((w) => aiCall(w, { job: "init", name, drop, js, wasm, ...s }))); },
    persist: async () => {
      const buf = await part(h.persist), groups = Math.ceil(h.persist.n / 32);
      return { scale: new Float32Array(buf.slice(0, groups * 4)), q: new Int8Array(buf, groups * 4, h.persist.n) };
    },
    close: () => pool.forEach((w) => w.terminate()),
  };
}
// 본보기 글자를 일꾼들에게 나눠 읽혀 조각 주소별 특징 합계를 하나로 모은다. onPart(이번에 읽은 글자들)
async function aiEncodeAll(pool, prep, onPart) {
  const nw = pool.length, { items, imgs } = prep;
  const sums = await Promise.all(pool.map((w, k) => {
    const mine = items.map((_, i) => i).filter((i) => i % nw === k);
    const im = new Float32Array(mine.length * AI_IMG), ad = new Int32Array(mine.length * 3);
    mine.forEach((i, j) => { im.set(imgs[i], j * AI_IMG); aiItemAddrs(items[i]).forEach((a, p) => (ad[j * 3 + p] = a)); });
    let mineDone = 0;
    return aiCall(w, { job: "encode", imgs: im, addrs: ad }, [im.buffer, ad.buffer], (d) => {
      const chars = mine.slice(mineDone, mineDone + d.n).map((i) => items[i].char);
      mineDone += d.n;
      if (onPart) onPart(chars);
    });
  }));
  const sum = sums[0];
  for (const s of sums.slice(1)) {
    for (let i = 0; i < s.cs.length; i++) sum.cs[i] += s.cs[i];
    for (let i = 0; i < s.ks.length; i++) sum.ks[i] += s.ks[i];
    for (let a = 0; a < AI_ADDRS; a++) sum.cnt[a] += s.cnt[a];
  }
  return sum;
}
// 조각 하나의 기억: 익힌 특징의 평균 + 조각마다 붙는 고정 특징
function aiMemAt(a, sum, pe, mem, skipMem) {
  const n = sum.cnt[a];
  for (let x = 0; x < AI_MS; x++) { const q = a * AI_MS + x; mem[q] = n ? sum.cs[q] / n + pe.q[q] * pe.scale[q >> 5] : 0; }
  for (let x = 0; x < AI_KS; x++) { const q = a * AI_KS + x; skipMem[q] = n ? sum.ks[q] / n : 0; }
}
const aiAddrsOf = (list) => { const a = new Int32Array(list.length * 3); list.forEach((c, i) => hangulParts(c).forEach((v, p) => (a[i * 3 + p] = AI_BASE[p] + v))); return a; };
// 글자들을 일꾼에게 나눠 그린다. t가 있으면 PNG, 없으면 회색 그림. onItem(글자, {gray | png})
function aiDecodeRun(pool, list, t, onItem) {
  const nw = pool.length;
  return Promise.all(pool.map((w, k) => {
    const mine = list.filter((_, i) => i % nw === k);
    return mine.length ? aiCall(w, { job: "decode", addrs: aiAddrsOf(mine), t }, null, (d) => d.items.forEach((it) => onItem(mine[it.i], it))) : null;
  }));
}
// 직접 쓴 글자와 획 굵기가 비슷해지는 밝기 기준
function aiPickT(imgs, grays) {
  const S = AI_SIZE, want = median(imgs.map((m) => boxFill((i) => m[i] < 0, S)));
  let t = 0.5, gap = Infinity;
  for (let s = 0; s <= 80; s++) {
    const tt = 0.1 + s * 0.01, tb = tt * 255;
    const cov = median(grays.map((g) => boxFill((i) => g[i] < tb, S)));
    if (Math.abs(cov - want) < gap) { t = tt; gap = Math.abs(cov - want); }
  }
  return { t, want };
}
// 회색 그림 → 투명 바탕 PNG. color(i): 칸 i의 색 [r,g,b] (없으면 먹색)
function aiPngOf(gray, t, color) {
  const S = AI_SIZE, c = document.createElement("canvas"); c.width = c.height = S;
  const ctx = c.getContext("2d"), im = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const ink = Math.min(1, Math.max(0, (t + 0.1 - gray[i] / 255) / 0.2)), rgb = color ? color(i) : null;
    im.data[i * 4] = rgb ? rgb[0] : 22; im.data[i * 4 + 1] = rgb ? rgb[1] : 24; im.data[i * 4 + 2] = rgb ? rgb[2] : 26; im.data[i * 4 + 3] = Math.round(ink * 255);
  }
  ctx.putImageData(im, 0, 0);
  return c.toDataURL("image/png");
}

// ---------- 전체 과정 ----------
// refs: [{char, png, skip?}] 직접 쓴 한글, skip: 만들지 않을 글자
// 결과는 onSave([{char, png}])로 조금씩 넘긴다. stopper.stop()으로 멈춘다.
// onEvent: 화면에 과정을 보여 주려고 알리는 것
//   {stage:"learn", chars}  본보기 글자를 읽음 · {stage:"memory", count} 조각 기억을 모음
//   {stage:"make", char, gray | png}  글자 하나를 만듦 (gray: 굵기 기준을 정하기 전의 회색 그림)
async function aiGenerate({ refs, skip, only, workers, onStatus, onSave, onEvent, stopper }) {
  const say = onStatus || (() => {}), ev = onEvent || (() => {});
  if (!(await aiModelGet())) throw new Error("AI 모델 파일을 먼저 골라 주세요");

  // 1) 본보기 글자를 모델 입력으로
  say("본보기 글자를 준비하는 중입니다…", 0);
  const prep = await aiPrepare(refs);
  const plan = aiPlan(prep.items, skip);
  let targets = plan.targets;
  if (only) targets = targets.filter((c) => only.includes(c));
  if (!targets.length) return { made: 0, lack: plan.lack, targets: 0 };

  // 2) 일꾼 준비
  const nw = Math.max(1, Math.min(workers || 4, targets.length));
  let m = null;
  const stopAll = () => { if (m) m.close(); for (const r of [...aiPending]) r(new Error("멈춤")); aiPending.clear(); };
  if (stopper) stopper.stop = () => { stopper.stopped = true; stopAll(); };
  const alive = () => !(stopper && stopper.stopped);
  try {
    m = await aiOpen(nw);
    if (!alive()) throw new Error("멈춤");

    // 3) 조각별 특징 평균
    say("AI 모델을 여는 중입니다…", 0);
    await m.init("enc", m.h.enc);
    let encDone = 0;
    const sum = await aiEncodeAll(m.pool, prep, (chars) => {
      ev({ stage: "learn", chars });
      encDone += chars.length;
      say(`내 글씨에서 조각 모양을 익히는 중입니다… ${encDone}/${prep.items.length}자`, 0);
    });
    const pe = await m.persist();
    const mem = new Float32Array(AI_ADDRS * AI_MS), skipMem = new Float32Array(AI_ADDRS * AI_KS);
    let learned = 0; // 익힌 조각 수 (초성·중성·종성 자리 68개 중)
    for (let a = 0; a < AI_ADDRS; a++) if (sum.cnt[a]) { learned++; aiMemAt(a, sum, pe, mem, skipMem); }

    // 4) 글자 만들기
    ev({ stage: "memory", count: learned });
    say("글자를 만들 준비를 하는 중입니다…", 0);
    await m.init("dec", m.h.dec, ["enc"]);
    await Promise.all(m.pool.map((w) => aiCall(w, { job: "memory", mem, skip: skipMem })));
    const t0 = performance.now();
    let made = 0;
    const total = targets.length;
    const progress = () => {
      const sec = (performance.now() - t0) / 1000, left = made ? Math.round(sec / made * (total - made)) : 0;
      say(`글자를 만드는 중입니다… ${made.toLocaleString("ko-KR")}/${total.toLocaleString("ko-KR")}자${made > 20 ? ` · 약 ${left >= 90 ? Math.round(left / 60) + "분" : left + "초"} 남음` : ""}`, made / total);
    };

    // 4-1) 고르게 뽑은 600자를 먼저 만들어 획 굵기 기준을 정한다
    const step = Math.max(1, Math.floor(total / 600));
    const sample = targets.filter((_, i) => i % step === 0).slice(0, 600);
    const grays = new Map();
    await aiDecodeRun(m.pool, sample, null, (c, it) => { grays.set(c, it.gray); made++; progress(); ev({ stage: "make", char: c, gray: it.gray }); });
    const { t, want } = aiPickT(prep.imgs, [...grays.values()]);
    await onSave([...grays].map(([char, g]) => ({ char, png: aiPngOf(g, t) })));

    // 4-2) 나머지를 만들며 조금씩 저장한다 (멈춰도 만든 만큼은 남는다)
    const sampled = new Set(sample);
    let buf = [], saving = Promise.resolve(), saved = sample.length;
    const flush = () => { const b = buf; buf = []; saved += b.length; saving = saving.then(() => onSave(b)); };
    await aiDecodeRun(m.pool, targets.filter((c) => !sampled.has(c)), t, (c, it) => {
      buf.push({ char: c, png: it.png });
      ev({ stage: "make", char: c, png: it.png });
      made++;
      progress();
      if (buf.length >= 300) flush();
    }).catch((e) => { if (alive()) throw e; });
    if (buf.length) flush();
    await saving;
    return { made: saved, total, t, want, lack: plan.lack, stopped: !alive() };
  } catch (e) {
    if (!alive()) return { stopped: true, made: 0 };
    throw e;
  } finally {
    stopAll();
  }
}

// ---------- 조각 보기 (5단계 'AI가 배운 글자 조각') ----------
// 본보기 글자로 조각 기억을 만들어 두고, 필요한 글자만 그려 본다.
// 본보기 하나를 어떤 조각에서 빼거나 넣으면 그 본보기만 다시 읽어 그 조각의 기억만 고친다 (전체를 다시 읽지 않는다).
async function aiPieceSession({ refs, workers, onStatus }) {
  const say = onStatus || (() => {});
  say("본보기 글자를 준비하는 중입니다…", 0);
  const prep = await aiPrepare(refs);
  const m = await aiOpen(Math.max(1, Math.min(workers || 2, 4)));
  let sum, pe;
  const mem = new Float32Array(AI_ADDRS * AI_MS), skipMem = new Float32Array(AI_ADDRS * AI_KS);
  try {
    say("AI 모델을 여는 중입니다…", 0);
    await m.init("enc", m.h.enc);
    let done = 0;
    sum = await aiEncodeAll(m.pool, prep, (chars) => { done += chars.length; say(`내 글씨에서 조각 모양을 익히는 중입니다… ${done}/${prep.items.length}자`, (done / prep.items.length) * 0.5); });
    pe = await m.persist();
    for (let a = 0; a < AI_ADDRS; a++) aiMemAt(a, sum, pe, mem, skipMem);
    say("조각을 그릴 준비를 하는 중입니다…", 0.5);
    await m.init("dec", m.h.dec); // enc도 남겨 둔다 (본보기를 빼고 넣을 때 다시 읽는다)
    await Promise.all(m.pool.map((w) => aiCall(w, { job: "memory", mem, skip: skipMem })));
  } catch (e) { m.close(); throw e; }

  // 일꾼에게 맡기는 일은 하나씩 차례로 (일꾼 하나가 두 일을 함께 받지 않게)
  let chain = Promise.resolve(), closed = false;
  const queue = (fn) => (chain = chain.then(fn, fn));
  const feats = new Map(); // 본보기 번호 → 조각 특징 (한 번 읽은 것은 기억)
  const featOf = async (i) => {
    if (!feats.has(i)) feats.set(i, await aiCall(m.pool[0], { job: "encodeEach", imgs: prep.imgs[i].slice() }));
    return feats.get(i);
  };
  // 본보기 i의 자리 p 특징을 합계에 더하거나(sign 1) 뺀다(-1). 바뀐 조각 주소를 돌려준다
  const apply = (i, p, sign, f) => {
    const a = AI_BASE[p] + hangulParts(prep.items[i].char)[p];
    const cs = f.comp.subarray(p * AI_MS, (p + 1) * AI_MS), ks = f.skip.subarray(p * AI_KS, (p + 1) * AI_KS);
    for (let x = 0; x < AI_MS; x++) sum.cs[a * AI_MS + x] += sign * cs[x];
    for (let x = 0; x < AI_KS; x++) sum.ks[a * AI_KS + x] += sign * ks[x];
    sum.cnt[a] += sign;
    return a;
  };
  const push = async (a) => {
    aiMemAt(a, sum, pe, mem, skipMem);
    await Promise.all(m.pool.map((w) => aiCall(w, { job: "memSet", a, m: mem.slice(a * AI_MS, (a + 1) * AI_MS), s: skipMem.slice(a * AI_KS, (a + 1) * AI_KS) })));
  };
  return {
    items: prep.items,
    // 조각 주소 a를 익히는 데 쓰는 본보기 수
    count: (a) => sum.cnt[a],
    // 조각 주소 a가 들어 있는 본보기 (뺀 것도 함께): [본보기 번호]
    sources(a) { const [p, v] = aiSlot(a); return prep.items.map((_, i) => i).filter((i) => hangulParts(prep.items[i].char)[p] === v); },
    pickT: (grays) => aiPickT(prep.imgs, grays).t,
    // 글자들을 그린다 → Map(글자 → 회색 그림). t를 주면 PNG
    draw: (chars, t) => queue(async () => {
      if (closed) throw new Error("닫힘");
      const out = new Map();
      await aiDecodeRun(m.pool, chars, t == null ? null : t, (c, it) => out.set(c, t == null ? it.gray : it.png));
      return out;
    }),
    // 본보기 i를 자리 p의 조각을 익힐 때 쓸지(use) 뺄지
    setUse: (i, p, use) => queue(async () => {
      const it = prep.items[i];
      if (it.skip.has(p) !== use) return;
      const a = apply(i, p, use ? 1 : -1, await featOf(i));
      if (use) it.skip.delete(p); else it.skip.add(p);
      await push(a);
    }),
    // 본보기 i의 그림이 바뀌었을 때 (고치기 창에서 고침)
    replace: (i, png) => queue(async () => {
      const it = prep.items[i], old = await featOf(i);
      const al = await glyphAlpha(png), box = aiInkBox(al.a, al.s);
      if (!box) return;
      Object.assign(it, { al, box });
      it.ref = { ...it.ref, png };
      prep.imgs[i] = toModelImage(al, box, prep.canvas);
      feats.delete(i);
      const f = await featOf(i), touched = [];
      for (let p = 0; p < 3; p++) if (!it.skip.has(p)) { apply(i, p, -1, old); touched.push(apply(i, p, 1, f)); }
      for (const a of touched) await push(a);
    }),
    close() { closed = true; m.close(); for (const r of [...aiPending]) r(new Error("닫힘")); aiPending.clear(); },
  };
}
