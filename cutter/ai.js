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
  let ort = null, sess = null, mem = null, skip = null;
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
      if (sess) { await sess.release(); sess = null; }
      const graph = new Uint8Array(await gunzip(m.graph));
      const w = unpack(m.packed, m.tensors, m.size);
      sess = await ort.InferenceSession.create(graph, { executionProviders: ["wasm"], externalData: [{ path: "w.bin", data: new Uint8Array(w.buffer) }] });
      return {};
    },
    // 직접 쓴 글자들 → 조각 주소별 특징 합계
    async encode(m) {
      const n = m.addrs.length / 3, cs = new Float32Array(68 * MS), ks = new Float32Array(68 * KS), cnt = new Int32Array(68);
      for (let i = 0; i < n; i += 4) {
        const b = Math.min(4, n - i);
        const out = await sess.run({ img: new ort.Tensor("float32", m.imgs.subarray(i * IMG, (i + b) * IMG), [b, 1, 128, 128]) });
        const c = out.comp.data, k = out.skip.data;
        for (let j = 0; j < b; j++) for (let p = 0; p < 3; p++) {
          const a = m.addrs[(i + j) * 3 + p], co = (j * 3 + p) * MS, ko = (j * 3 + p) * KS;
          cnt[a]++;
          for (let x = 0; x < MS; x++) cs[a * MS + x] += c[co + x];
          for (let x = 0; x < KS; x++) ks[a * KS + x] += k[ko + x];
        }
        postMessage({ type: "part", n: b });
      }
      return { result: { cs, ks, cnt }, transfer: [cs.buffer, ks.buffer, cnt.buffer] };
    },
    async memory(m) { mem = m.mem; skip = m.skip; return {}; },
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
        const out = await sess.run({ comp: new ort.Tensor("float32", comp, [b, 3, 256, 16, 16]), skip: new ort.Tensor("float32", sk, [b, 3, 128, 32, 32]) });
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

// 본보기 글자(직접 쓴 한글)와 만들 수 있는 글자 목록
function aiPlan(refChars, skip) {
  const have = [new Set(), new Set(), new Set()];
  for (const c of refChars) hangulParts(c).forEach((v, k) => have[k].add(v));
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

// ---------- 전체 과정 ----------
// refs: [{char, png}] 직접 쓴 한글(고른 후보), skip: 만들지 않을 글자
// 결과는 onSave([{char, png}])로 조금씩 넘긴다. stopper.stop()으로 멈춘다.
// onEvent: 화면에 과정을 보여 주려고 알리는 것
//   {stage:"learn", chars}  본보기 글자를 읽음 · {stage:"memory", count} 조각 기억을 모음
//   {stage:"make", char, gray | png}  글자 하나를 만듦 (gray: 굵기 기준을 정하기 전의 회색 그림)
async function aiGenerate({ refs, skip, only, workers, onStatus, onSave, onEvent, stopper }) {
  const say = onStatus || (() => {}), ev = onEvent || (() => {});
  const rec = await aiModelGet();
  if (!rec) throw new Error("AI 모델 파일을 먼저 골라 주세요");
  const blob = rec.blob, h = await aiReadHeader(blob);
  const part = (o) => blob.slice(h.dataStart + o.off, h.dataStart + o.off + o.len).arrayBuffer();

  // 1) 본보기 글자를 모델 입력으로
  say("본보기 글자를 준비하는 중입니다…", 0);
  const items = [];
  for (const r of refs) {
    const al = await glyphAlpha(r.png), box = aiInkBox(al.a, al.s);
    if (box) items.push({ char: r.char, al, box });
  }
  if (!items.length) throw new Error("직접 쓴 한글이 없습니다");
  const sides = items.map((it) => Math.max(it.box.w, it.box.h)).sort((a, b) => a - b);
  const canvas = sides[Math.floor(sides.length * 0.9)];
  const imgs = items.map((it) => toModelImage(it.al, it.box, canvas));
  const plan = aiPlan(items.map((it) => it.char), skip);
  let targets = plan.targets;
  if (only) targets = targets.filter((c) => only.includes(c));
  if (!targets.length) return { made: 0, lack: plan.lack, targets: 0 };

  // 2) 일꾼 준비
  const nw = Math.max(1, Math.min(workers || 4, targets.length));
  const [js, wasmGz] = await Promise.all([part(h.ort.js), part(h.ort.wasm)]);
  const wasm = await gunzip(wasmGz);
  const section = async (g) => {
    const start = Math.min(g.graph.off, ...g.tensors.map((t) => t.off)), end = g.graph.off + g.graph.len;
    const buf = await blob.slice(h.dataStart + start, h.dataStart + end).arrayBuffer();
    return { graph: buf.slice(g.graph.off - start, end - start), packed: buf, tensors: g.tensors.map((t) => ({ ...t, off: t.off - start })), size: g.size };
  };
  const pool = [];
  const stopAll = () => { pool.forEach((w) => w.terminate()); for (const r of [...aiPending]) r(new Error("멈춤")); aiPending.clear(); };
  if (stopper) stopper.stop = () => { stopper.stopped = true; stopAll(); };
  const alive = () => !(stopper && stopper.stopped);
  try {
    for (let i = 0; i < nw; i++) pool.push(aiWorker());
    if (!alive()) throw new Error("멈춤");
    const init = async (g) => { const s = await section(g); await Promise.all(pool.map((w) => aiCall(w, { job: "init", js, wasm, ...s }))); };

    // 3) 조각별 특징 평균 (본보기 글자를 일꾼에게 나눠 맡긴다)
    say("AI 모델을 여는 중입니다…", 0);
    await init(h.enc);
    let encDone = 0;
    const MS = 256 * 16 * 16, KS = 128 * 32 * 32;
    const sums = await Promise.all(pool.map((w, k) => {
      const mine = items.map((_, i) => i).filter((i) => i % nw === k);
      const im = new Float32Array(mine.length * AI_SIZE * AI_SIZE), ad = new Int32Array(mine.length * 3);
      mine.forEach((i, j) => { im.set(imgs[i], j * AI_SIZE * AI_SIZE); hangulParts(items[i].char).forEach((v, p) => (ad[j * 3 + p] = AI_BASE[p] + v)); });
      let mineDone = 0;
      return aiCall(w, { job: "encode", imgs: im, addrs: ad }, [im.buffer, ad.buffer], (d) => {
        ev({ stage: "learn", chars: mine.slice(mineDone, mineDone + d.n).map((i) => items[i].char) });
        mineDone += d.n; encDone += d.n;
        say(`내 글씨에서 조각 모양을 익히는 중입니다… ${encDone}/${items.length}자`, 0);
      });
    }));
    const persist = await part(h.persist);
    const pGroups = Math.ceil(h.persist.n / 32), pScale = new Float32Array(persist.slice(0, pGroups * 4)), pQ = new Int8Array(persist, pGroups * 4, h.persist.n);
    const mem = new Float32Array(AI_ADDRS * MS), skipMem = new Float32Array(AI_ADDRS * KS);
    let learned = 0; // 익힌 조각 수 (초성·중성·종성 자리 68개 중)
    for (let a = 0; a < AI_ADDRS; a++) {
      let n = 0;
      for (const s of sums) n += s.cnt[a];
      if (!n) continue;
      learned++;
      for (let x = 0; x < MS; x++) {
        let v = 0;
        for (const s of sums) v += s.cs[a * MS + x];
        const q = a * MS + x;
        mem[q] = v / n + pQ[q] * pScale[q >> 5];
      }
      for (let x = 0; x < KS; x++) {
        let v = 0;
        for (const s of sums) v += s.ks[a * KS + x];
        skipMem[a * KS + x] = v / n;
      }
    }

    // 4) 글자 만들기
    ev({ stage: "memory", count: learned });
    say("글자를 만들 준비를 하는 중입니다…", 0);
    await init(h.dec);
    await Promise.all(pool.map((w) => aiCall(w, { job: "memory", mem, skip: skipMem })));
    const t0 = performance.now();
    let made = 0;
    const total = targets.length;
    const progress = () => {
      const sec = (performance.now() - t0) / 1000, left = made ? Math.round(sec / made * (total - made)) : 0;
      say(`글자를 만드는 중입니다… ${made.toLocaleString("ko-KR")}/${total.toLocaleString("ko-KR")}자${made > 20 ? ` · 약 ${left >= 90 ? Math.round(left / 60) + "분" : left + "초"} 남음` : ""}`, made / total);
    };
    const addrsOf = (list) => { const a = new Int32Array(list.length * 3); list.forEach((c, i) => hangulParts(c).forEach((v, p) => (a[i * 3 + p] = AI_BASE[p] + v))); return a; };
    const run = (list, t, onItem) => Promise.all(pool.map((w, k) => {
      const mine = list.filter((_, i) => i % nw === k);
      return mine.length ? aiCall(w, { job: "decode", addrs: addrsOf(mine), t }, null, (d) => d.items.forEach((it) => onItem(mine[it.i], it))) : null;
    }));

    // 4-1) 고르게 뽑은 600자를 먼저 만들어 획 굵기 기준을 정한다
    const step = Math.max(1, Math.floor(total / 600));
    const sample = targets.filter((_, i) => i % step === 0).slice(0, 600);
    const grays = new Map();
    await run(sample, null, (c, it) => { grays.set(c, it.gray); made++; progress(); ev({ stage: "make", char: c, gray: it.gray }); });
    const S = AI_SIZE;
    const want = median(imgs.map((m) => boxFill((i) => m[i] < 0, S)));
    let best = 0.5, gap = Infinity;
    const gl = [...grays.values()];
    for (let s = 0; s <= 80; s++) {
      const t = 0.1 + s * 0.01, tb = t * 255;
      const cov = median(gl.map((g) => boxFill((i) => g[i] < tb, S)));
      if (Math.abs(cov - want) < gap) { best = t; gap = Math.abs(cov - want); }
    }
    const t = best;
    const pngOf = (gray) => {
      const c = document.createElement("canvas"); c.width = c.height = S;
      const ctx = c.getContext("2d"), im = ctx.createImageData(S, S);
      for (let i = 0; i < S * S; i++) {
        const ink = Math.min(1, Math.max(0, (t + 0.1 - gray[i] / 255) / 0.2));
        im.data[i * 4] = 22; im.data[i * 4 + 1] = 24; im.data[i * 4 + 2] = 26; im.data[i * 4 + 3] = Math.round(ink * 255);
      }
      ctx.putImageData(im, 0, 0);
      return c.toDataURL("image/png");
    };
    let buf = [...grays].map(([char, g]) => ({ char, png: pngOf(g) }));
    await onSave(buf);
    buf = [];

    // 4-2) 나머지를 만들며 조금씩 저장한다 (멈춰도 만든 만큼은 남는다)
    const sampled = new Set(sample);
    let saving = Promise.resolve(), saved = sample.length;
    const flush = () => { const b = buf; buf = []; saved += b.length; saving = saving.then(() => onSave(b)); };
    await run(targets.filter((c) => !sampled.has(c)), t, (c, it) => {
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
