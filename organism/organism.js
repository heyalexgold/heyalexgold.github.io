/* An organism spends a year in the aspens.
   Simplified browser version of the beauty-organism model:
   - 192x144 look, 432 colour patches of 8x8 (luminance + two opponent channels), each mean-removed and contrast-normalised
   - 16 detail templates and 8 whole-scene ("gist") templates learned online with Sanger's rule
   - long-term + short-term reservoir of past looks used as an exam; reward = drop in description cost on it
   - one memory per calendar month
   Frames arrive packed in texture atlases listed in frames/manifest.json. */
{
'use strict';
const BASE = 'organism/frames/';
const HOST = document.querySelector('.org-host');
const W = 192, H = 144, GX = 24, GY = 18, NP = GX * GY, DL = 192;
const GSX = 12, GSY = 9, GB = 16, DG = GSX * GSY * 3, KG = 8, KL = 16;
const LEARN_P = 160, LONG_CAP = 80, SHORT_CAP = 40, SHORT_EVERY = 4, RES_PATCHES = 4;
const FLOOR_L = 0.3, EPS_L = 2e-4, EPS_G = 5e-5, ETA_FLOOR = 0.02, CHILDHOOD = 120, MEM_FLOOR = 0.2, DUP_DIST = 5;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ---------- seeded random: a fresh seed every life, so no two years are alike (add ?seed=123 to the page URL to replay one) ---------- */
const newSeed = () => { const q = +new URLSearchParams(location.search).get('seed'); if (q) return (q >>> 0) || 1; try { return crypto.getRandomValues(new Uint32Array(1))[0] || 1; } catch (e) { return (Math.random() * 4294967295 | 0) || 1; } };
let seed = newSeed();
const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };

/* ---------- buffers ---------- */
const chL = new Float32Array(W * H), chRG = new Float32Array(W * H), chBY = new Float32Array(W * H);
const patchAll = new Float32Array(NP * DL), patchMean = new Float32Array(NP * 3), patchScale = new Float32Array(NP);
const gist = new Float32Array(DG);
const tmpL = new Float32Array(DL), tmpG = new Float32Array(DG), yBuf = new Float32Array(64), rBuf = new Float32Array(DG);
const accL = new Float32Array(KL * DL), X = new Float32Array(LEARN_P * DL), idx = new Int32Array(LEARN_P);
const mapOld = new Float32Array(NP), yL = new Float32Array(KL), yG = new Float32Array(KG), yTmp = new Float32Array(KG), sumY2 = new Float64Array(KL);

function prep(px) {
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    const r = px[p] / 255, g = px[p + 1] / 255, b = px[p + 2] / 255;
    chL[i] = (r + g + b) / 3; chRG[i] = r - g; chBY[i] = b - (r + g) / 2;
  }
  const chs = [chL, chRG, chBY];
  for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
    const pi = gy * GX + gx, off = pi * DL; let nn = 0;
    for (let c = 0; c < 3; c++) {
      const ch = chs[c], co = off + c * 64; let s = 0;
      for (let y = 0; y < 8; y++) { const row = (gy * 8 + y) * W + gx * 8; for (let x = 0; x < 8; x++) { const v = ch[row + x]; patchAll[co + y * 8 + x] = v; s += v; } }
      const m = s / 64; patchMean[pi * 3 + c] = m;
      for (let t = 0; t < 64; t++) { const v = patchAll[co + t] - m; patchAll[co + t] = v; nn += v * v; }
    }
    const sc = Math.max(Math.sqrt(nn), FLOOR_L); patchScale[pi] = sc; const inv = 1 / sc;
    for (let t = 0; t < DL; t++) patchAll[off + t] *= inv;
  }
  for (let c = 0; c < 3; c++) {
    const ch = chs[c];
    for (let gy = 0; gy < GSY; gy++) for (let gx = 0; gx < GSX; gx++) {
      let s = 0;
      for (let y = 0; y < GB; y++) { const row = (gy * GB + y) * W + gx * GB; for (let x = 0; x < GB; x++) s += ch[row + x]; }
      gist[c * GSX * GSY + gy * GSX + gx] = s / (GB * GB);
    }
  }
}

function gram(Wt, k, d) {
  for (let j = 0; j < k; j++) {
    const oj = j * d;
    for (let i = 0; i < j; i++) { const oi = i * d; let dt = 0; for (let t = 0; t < d; t++) dt += Wt[oj + t] * Wt[oi + t]; for (let t = 0; t < d; t++) Wt[oj + t] -= dt * Wt[oi + t]; }
    let nn = 0; for (let t = 0; t < d; t++) nn += Wt[oj + t] * Wt[oj + t]; nn = Math.sqrt(nn);
    if (nn < 1e-6) { for (let t = 0; t < d; t++) Wt[oj + t] = rand() - 0.5; j--; continue; }
    for (let t = 0; t < d; t++) Wt[oj + t] /= nn;
  }
}

function newMind() {
  const m = { WL: new Float32Array(KL * DL), muL: new Float32Array(DL), WG: new Float32Array(KG * DG), muG: new Float32Array(DG), sG: 0.05,
    varG: new Float32Array(KG).fill(1e-3), varY: new Float32Array(KL).fill(1e-6), eRes: 0, eRaw: 0, n: 0 };
  for (let i = 0; i < m.WL.length; i++) m.WL[i] = rand() - 0.5;
  for (let i = 0; i < m.WG.length; i++) m.WG[i] = rand() - 0.5;
  gram(m.WL, KL, DL); gram(m.WG, KG, DG);
  return m;
}

let M, st, lastTot = 0;
function energyL(src, off) {
  const Wt = M.WL, mu = M.muL; let tot = 0;
  for (let t = 0; t < DL; t++) { const v = src[off + t] - mu[t]; tmpL[t] = v; tot += v * v; }
  let py = 0;
  for (let j = 0; j < KL; j++) { const o = j * DL; let y = 0; for (let t = 0; t < DL; t++) y += Wt[o + t] * tmpL[t]; yL[j] = y; py += y * y; }
  lastTot = tot; const e = tot - py; return e > 0 ? e : 0;
}
function energyG(g, yOut) {
  const Wt = M.WG, mu = M.muG, inv = 1 / M.sG; let tot = 0;
  for (let t = 0; t < DG; t++) { const v = (g[t] - mu[t]) * inv; tmpG[t] = v; tot += v * v; }
  let py = 0;
  for (let j = 0; j < KG; j++) { const o = j * DG; let y = 0; for (let t = 0; t < DG; t++) y += Wt[o + t] * tmpG[t]; if (yOut) yOut[j] = y; py += y * y; }
  const e = tot - py; return e > 0 ? e : 0;
}
const costL = e => 0.5 * Math.log2(e / DL + EPS_L);
const costG = e => 0.5 * Math.log2(e / DG + EPS_G);
const QSTEP = 1 / 255, QK = 2 * Math.PI * Math.E / (QSTEP * QSTEP);
const bitsFor = v => 0.5 * Math.log2(1 + QK * Math.max(v, 0));
function lookKB() {
  let coef = 0; for (let j = 0; j < KL; j++) coef += bitsFor(M.varY[j]);
  return { kb: NP * (coef + (DL - KL) * bitsFor(M.eRes / (DL - KL)) + 32) / 8192, kb0: NP * (DL * bitsFor(M.eRaw / DL) + 32) / 8192 };
}

function sangerL(eta) {
  const Wt = M.WL, mu = M.muL, y = yBuf, r = rBuf;
  accL.fill(0);
  for (let p = 0; p < LEARN_P; p++) {
    const off = p * DL;
    for (let t = 0; t < DL; t++) r[t] = X[off + t] - mu[t];
    for (let j = 0; j < KL; j++) { const o = j * DL; let s = 0; for (let t = 0; t < DL; t++) s += Wt[o + t] * r[t]; y[j] = s; }
    for (let j = 0; j < KL; j++) { const o = j * DL, yj = y[j]; for (let t = 0; t < DL; t++) { r[t] -= yj * Wt[o + t]; accL[o + t] += yj * r[t]; } }
  }
  const sc = eta / LEARN_P;
  for (let i = 0; i < KL * DL; i++) Wt[i] += sc * accL[i];
  gram(Wt, KL, DL);
}
function sangerG(eta) {
  const Wt = M.WG, mu = M.muG, inv = 1 / M.sG, y = yBuf, r = rBuf; let tot = 0;
  for (let t = 0; t < DG; t++) { r[t] = (gist[t] - mu[t]) * inv; tot += r[t] * r[t]; }
  const e = eta / Math.max(1, tot);
  for (let j = 0; j < KG; j++) { const o = j * DG; let s = 0; for (let t = 0; t < DG; t++) s += Wt[o + t] * r[t]; y[j] = s; }
  for (let j = 0; j < KG; j++) { const o = j * DG, yj = y[j]; for (let t = 0; t < DG; t++) { r[t] -= yj * Wt[o + t]; Wt[o + t] += e * yj * r[t]; } }
  gram(Wt, KG, DG);
}

const mkStat = () => ({ m: 0, v: 1e-6, n: 0 });
function zUpdate(s, val) {
  let z = 0;
  if (s.n > 8) z = (val - s.m) / Math.sqrt(s.v + 1e-12);
  if (s.n === 0) { s.m = val; s.v = 1e-6; }
  else { const a = Math.max(1 / (s.n + 1), 0.01), d = val - s.m; s.m += a * d; s.v = (1 - a) * (s.v + a * d * d); }
  s.n++; return clamp(z, -6, 6);
}

function fresh() {
  seed = newSeed();
  M = newMind();
  st = { look: 0, long: [], short: [], shortPos: 0, memories: [], cand: null, month: -1,
    K: [], K0: [], P: [], emaK: 0, emaK0: 0, emaP: 0, z: { IL: mkStat(), IG: mkStat(), BL: mkStat(), BG: mkStat() }, last: null };
}

function nearDuplicate(y) {
  for (const m of st.memories) {
    energyG(m.g, yTmp);
    let d = 0; for (let j = 0; j < KG; j++) { const df = y[j] - yTmp[j]; d += df * df / Math.max(M.varG[j], 1e-4); }
    if (d < DUP_DIST) return true;
  }
  return false;
}
function commit() {
  const c = st.cand; st.cand = null;
  if (!c || c.score < MEM_FLOOR) return;
  st.memories.push(c); memDirty = true;
}

/* ---------- one look ---------- */
function doLook(px, frame) {
  const d = new Date(frame.t + ':00Z'), mk = d.getUTCFullYear() * 12 + d.getUTCMonth();
  if (mk !== st.month) { commit(); st.month = mk; }
  prep(px);

  let sumOld = 0;
  for (let pi = 0; pi < NP; pi++) { const c = costL(energyL(patchAll, pi * DL)); mapOld[pi] = c; sumOld += c; }
  const cGold = costG(energyG(gist, null));
  const res = st.long.concat(st.short);
  let rLold = 0, rGold = 0;
  for (const mo of res) { for (let q = 0; q < RES_PATCHES; q++) rLold += costL(energyL(mo.p, q * DL)); rGold += costG(energyG(mo.g, null)); }

  for (let i = 0; i < LEARN_P; i++) { const pi = (rand() * NP) | 0; idx[i] = pi; X.set(patchAll.subarray(pi * DL, pi * DL + DL), i * DL); }
  const eta = Math.max(0.5 / (1 + M.n / 300), ETA_FLOOR), etaG = Math.max(0.3 / (1 + M.n / 300), ETA_FLOOR * 0.6);
  sangerL(eta); sangerG(etaG);

  let tNew = 0, tOld = 0, sumRes = 0, sumRaw = 0;
  sumY2.fill(0);
  for (let i = 0; i < LEARN_P; i++) {
    const pi = idx[i], en = energyL(X, i * DL);
    tNew += costL(en); tOld += mapOld[pi];
    const sc2 = patchScale[pi] * patchScale[pi];
    sumRes += en * sc2; sumRaw += lastTot * sc2;
    for (let j = 0; j < KL; j++) sumY2[j] += yL[j] * yL[j] * sc2;
  }
  const cGnew = costG(energyG(gist, yG));
  let rLnew = 0, rGnew = 0;
  for (const mo of res) { for (let q = 0; q < RES_PATCHES; q++) rLnew += costL(energyL(mo.p, q * DL)); rGnew += costG(energyG(mo.g, null)); }

  const todayL = (tOld - tNew) / LEARN_P, todayG = cGold - cGnew;
  let progL = todayL, progG = todayG;
  if (res.length) { progL = 0.85 * (rLold - rLnew) / (res.length * RES_PATCHES) + 0.15 * todayL; progG = 0.85 * (rGold - rGnew) / res.length + 0.15 * todayG; }
  const beautyL = -tNew / LEARN_P, beautyG = -cGnew;
  const z = st.z;
  const I = clamp((zUpdate(z.IL, progL) + zUpdate(z.IG, progG)) / 2, -6, 6);
  const B = clamp((zUpdate(z.BL, beautyL) + zUpdate(z.BG, beautyG)) / 2, -6, 6);

  const a = Math.max(1 / (M.n + 1), 0.004);
  for (let t = 0; t < DL; t++) { let s = 0; for (let i = 0; i < LEARN_P; i++) s += X[i * DL + t]; M.muL[t] += a * (s / LEARN_P - M.muL[t]); }
  if (M.n > 0) { let nn = 0; for (let t = 0; t < DG; t++) { const v = gist[t] - M.muG[t]; nn += v * v; } M.sG = Math.max(0.05, Math.sqrt((1 - a) * M.sG * M.sG + a * nn)); }
  for (let t = 0; t < DG; t++) M.muG[t] += a * (gist[t] - M.muG[t]);
  for (let j = 0; j < KG; j++) M.varG[j] += a * (yG[j] * yG[j] - M.varG[j]);
  const inv = 1 / LEARN_P;
  if (M.n === 0) { M.eRes = sumRes * inv; M.eRaw = sumRaw * inv; for (let j = 0; j < KL; j++) M.varY[j] = sumY2[j] * inv; }
  else { M.eRes += a * (sumRes * inv - M.eRes); M.eRaw += a * (sumRaw * inv - M.eRaw); for (let j = 0; j < KL; j++) M.varY[j] += a * (sumY2[j] * inv - M.varY[j]); }

  const kb = lookKB(), aS = 1 / 6, rawP = (progL + progG) / 2;
  if (!st.K.length) { st.emaK = kb.kb; st.emaK0 = kb.kb0; st.emaP = rawP; }
  st.emaK += aS * (kb.kb - st.emaK); st.emaK0 += aS * (kb.kb0 - st.emaK0); st.emaP += aS * (rawP - st.emaP);
  st.K.push(st.emaK); st.K0.push(st.emaK0); st.P.push(st.emaP);

  const score = I + 0.5 * B;
  if (M.n >= CHILDHOOD && (!st.cand || score > st.cand.score) && !nearDuplicate(yG)) {
    const thumb = document.createElement('canvas'); thumb.width = W; thumb.height = H; thumb.getContext('2d').drawImage(work, 0, 0);
    st.cand = { score, I, B, look: st.look, frame, g: gist.slice(), thumb };
  }

  const mo = { g: gist.slice(), p: new Float32Array(RES_PATCHES * DL) };
  for (let q = 0; q < RES_PATCHES; q++) { const pi = (rand() * NP) | 0; mo.p.set(patchAll.subarray(pi * DL, pi * DL + DL), q * DL); }
  if (st.long.length < LONG_CAP) st.long.push(mo); else { const j = (rand() * (st.look + 1)) | 0; if (j < LONG_CAP) st.long[j] = mo; }
  if (rand() < 1 / SHORT_EVERY) { if (st.short.length < SHORT_CAP) st.short.push(mo); else { st.short[st.shortPos] = mo; st.shortPos = (st.shortPos + 1) % SHORT_CAP; } }

  M.n++; st.look++;
  st.last = { I, B, frame, kb: st.emaK, kb0: st.emaK0 };
}

/* ---------- frames from atlases ---------- */
let man = null, atlases = [], frames = [];
const work = document.createElement('canvas'); work.width = W; work.height = H;
const wctx = work.getContext('2d', { willReadFrequently: true });

function loadAtlas(i) {
  const a = atlases[i];
  if (a.promise) return a.promise;
  a.promise = new Promise((ok, fail) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { a.img = img; loadNote(); ok(img); };
    img.onerror = () => { a.promise = null; fail(new Error('atlas ' + i)); };
    img.src = BASE + a.file;
  });
  return a.promise;
}
function release(i) { const a = atlases[i]; if (a && a.img) { a.img.src = ''; a.img = null; a.promise = null; loadNote(); } }
function loadNote() {
  if (!man) return;
  $('loadNote').textContent = atlases.filter(a => a.img).length + ' of ' + atlases.length + ' sheets of photos in memory. They stream in as it goes, so a phone only ever holds two.';
}
async function frameInto(ctx, f, w, h) {
  const img = await loadAtlas(f.a), [tw, th] = man.tile;
  ctx.drawImage(img, (f.i % man.cols) * tw, ((f.i / man.cols) | 0) * th, tw, th, 0, 0, w, h);
}

/* ---------- drawing ---------- */
const view = $('view'), vctx = view.getContext('2d');
vctx.imageSmoothingQuality = 'high';
const recCh = [new Float32Array(W * H), new Float32Array(W * H), new Float32Array(W * H)];
const rec = document.createElement('canvas'); rec.width = W; rec.height = H; const rctx = rec.getContext('2d');
const recImg = new ImageData(W, H);

function rebuild() {
  const Wt = M.WL, mu = M.muL;
  for (let pi = 0; pi < NP; pi++) {
    const off = pi * DL, gx = pi % GX, gy = (pi / GX) | 0;
    for (let t = 0; t < DL; t++) { tmpL[t] = patchAll[off + t] - mu[t]; rBuf[t] = mu[t]; }
    for (let j = 0; j < KL; j++) { const o = j * DL; let y = 0; for (let t = 0; t < DL; t++) y += Wt[o + t] * tmpL[t]; for (let t = 0; t < DL; t++) rBuf[t] += y * Wt[o + t]; }
    const sc = patchScale[pi];
    for (let c = 0; c < 3; c++) { const m = patchMean[pi * 3 + c], ch = recCh[c], co = c * 64; for (let y = 0; y < 8; y++) { const row = (gy * 8 + y) * W + gx * 8; for (let x = 0; x < 8; x++) ch[row + x] = rBuf[co + y * 8 + x] * sc + m; } }
  }
  const d = recImg.data;
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    const L = recCh[0][i], RG = recCh[1][i], BY = recCh[2][i], a = 2 * L - 0.6666667 * BY;
    d[p] = clamp((a + RG) * 0.5, 0, 1) * 255; d[p + 1] = clamp((a - RG) * 0.5, 0, 1) * 255; d[p + 2] = clamp(BY + a * 0.5, 0, 1) * 255; d[p + 3] = 255;
  }
  rctx.putImageData(recImg, 0, 0);
}
const rview = $('rview'), rvctx = rview.getContext('2d');
let overlay = 'none';
function drawView() {
  const w = view.width, h = view.height, cw = w / GX, ch = h / GY;
  vctx.drawImage(work, 0, 0, w, h);
  rvctx.drawImage(rec, 0, 0, rview.width, rview.height);
  if (!st.last) return;
  if (overlay === 'surprise') {
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < NP; i++) { const v = mapOld[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    const span = (mx - mn) || 1;
    vctx.fillStyle = 'rgba(8,12,10,0.35)'; vctx.fillRect(0, 0, w, h);
    for (let pi = 0; pi < NP; pi++) {
      const t = Math.pow((mapOld[pi] - mn) / span, 1.6); if (t < 0.05) continue;
      vctx.fillStyle = 'rgba(236,70,150,' + (0.75 * t).toFixed(3) + ')';
      vctx.fillRect((pi % GX) * cw, ((pi / GX) | 0) * ch, cw + 0.5, ch + 0.5);
    }
  } else if (overlay === 'focus') {
    // the patches it studied this look (the ones it sampled to learn from), shown bright against a dimmed photo
    vctx.fillStyle = 'rgba(8,12,10,0.62)'; vctx.fillRect(0, 0, w, h);
    const seen = new Set(); for (let i = 0; i < LEARN_P; i++) seen.add(idx[i]);
    vctx.strokeStyle = 'rgba(255,255,255,0.55)'; vctx.lineWidth = 1;
    for (const pi of seen) {
      const gx = pi % GX, gy = (pi / GX) | 0;
      vctx.drawImage(work, gx * 8, gy * 8, 8, 8, gx * cw, gy * ch, cw, ch);
      vctx.strokeRect(gx * cw + 0.5, gy * ch + 0.5, cw - 1, ch - 1);
    }
  }
}

const t8 = document.createElement('canvas'); t8.width = 8; t8.height = 8; const t8c = t8.getContext('2d');
function drawTemplates() {
  const cv = $('tpl'), cols = 8, tile = 44, gap = 6;
  cv.width = cols * tile + (cols - 1) * gap; cv.height = 2 * tile + gap;
  const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
  for (let j = 0; j < KL; j++) {
    const off = j * DL; let mx = 1e-9; for (let t = 0; t < DL; t++) mx = Math.max(mx, Math.abs(M.WL[off + t]));
    const s = 0.45 / mx, id = t8c.createImageData(8, 8), d = id.data;
    for (let i = 0, p = 0; i < 64; i++, p += 4) {
      const L = 0.5 + M.WL[off + i] * s, RG = M.WL[off + 64 + i] * s, BY = M.WL[off + 128 + i] * s, a = 2 * L - 0.6666667 * BY;
      d[p] = clamp((a + RG) * 0.5, 0, 1) * 255; d[p + 1] = clamp((a - RG) * 0.5, 0, 1) * 255; d[p + 2] = clamp(BY + a * 0.5, 0, 1) * 255; d[p + 3] = 255;
    }
    t8c.putImageData(id, 0, 0);
    g.drawImage(t8, (j % cols) * (tile + gap), ((j / cols) | 0) * (tile + gap), tile, tile);
  }
}

const probe = document.createElement('i'); probe.style.display = 'none'; HOST.appendChild(probe);
function css(n) { if (n === '--sans' || n === '--serif') return getComputedStyle(HOST).fontFamily; probe.style.color = 'var(' + n + ')'; return getComputedStyle(probe).color; }
function drawChart() {
  if (!st) return;   // a resize can arrive before the demo has started
  const cv = $('chart'), r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  const Wc = Math.max(1, Math.round(r.width * dpr)), Hc = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== Wc || cv.height !== Hc) { cv.width = Wc; cv.height = Hc; }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = r.width, h = r.height; g.clearRect(0, 0, w, h);
  const cG = css('--grove'), cGold = css('--gold'), cM = css('--muted'), cL = css('--line');
  g.font = '11px ' + css('--sans');
  const narrow = true, x0 = 40, xw = w - x0 - 6, N = frames.length || 1, top = 14, bot = h - 22, mid = top + (bot - top) * 0.58;
  const xOf = i => x0 + (N > 1 ? i / (N - 1) : 0) * xw;
  // month lines
  g.strokeStyle = cL; g.fillStyle = cM; g.lineWidth = 1; g.setLineDash([2, 4]);
  let lastM = -1, lastX = -1e9;
  frames.forEach((f, i) => {
    const m = +f.t.slice(5, 7);
    if (m !== lastM) {
      if (lastM !== -1) { const x = xOf(i); g.beginPath(); g.moveTo(x, top); g.lineTo(x, bot); g.stroke(); }
      const x = xOf(i);
      if (x - lastX > 30) { g.fillText(MONTHS[m - 1].slice(0, 3), x + 3, h - 5); lastX = x; }
      lastM = m;
    }
  });
  g.setLineDash([]);
  const n = st.K.length;
  const line = (arr, col, yOf, dash) => {
    if (!n) return;
    const step = Math.max(1, Math.floor(n / Math.max(1, xw)));
    g.strokeStyle = col; g.lineWidth = 1.8; g.setLineDash(dash ? [4, 4] : []); g.beginPath();
    for (let i = 0; i < n; i += step) { const x = xOf(i), y = yOf(arr[i]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.lineTo(xOf(n - 1), yOf(arr[n - 1])); g.stroke(); g.setLineDash([]);
  };
  // top panel: kB
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { lo = Math.min(lo, st.K[i], st.K0[i]); hi = Math.max(hi, st.K[i], st.K0[i]); }
  if (!n) { lo = 0; hi = 1; }
  const pad = (hi - lo) * 0.08 || 1; const yK = v => top + (mid - 12 - top) * (1 - (v - (lo - pad)) / ((hi + pad) - (lo - pad)));
  g.fillStyle = cM;
  if (n) { g.fillText(Math.round(hi) + ' kB', 2, yK(hi) + 4); g.fillText(Math.round(lo) + ' kB', 2, yK(lo) + 4); }
  line(st.K0, cM, yK, true); line(st.K, cG, yK, false);
  // bottom panel: progress
  let plo = 0, phi = 1e-6;
  for (let i = 0; i < n; i++) { plo = Math.min(plo, st.P[i]); phi = Math.max(phi, st.P[i]); }
  const yP = v => mid + 8 + (bot - mid - 8) * (1 - (v - plo) / (phi - plo));
  g.strokeStyle = cL; g.beginPath(); g.moveTo(x0, yP(0)); g.lineTo(w, yP(0)); g.stroke();
  g.fillStyle = cM; g.fillText('0', narrow ? 26 : 38, yP(0) + 4);
  line(st.P, cGold, yP, false);
  // memory ticks
  g.strokeStyle = cGold; g.lineWidth = 2.5;
  for (const m of st.memories) { const x = xOf(m.look); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 10); g.stroke(); }
  if (!n) { g.fillStyle = cM; g.font = 'italic 13px ' + css('--sans'); g.fillText('Its year begins when you press Start.', x0 + 8, (top + mid) / 2); }
}

function fmtDate(t) { const d = new Date(t + ':00Z'); return d.toLocaleString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
function sayLine() {
  const L = st.last; if (!L) return 'Press Start to begin its year.';
  if (M.n < 40) return 'Its patterns are still noise. Everything is surprising and nothing is easy to describe yet.';
  if (L.I > 1.8) return 'This look taught it a lot: learning from it made its old photos easier to describe.';
  if (L.B > 1.5) return 'This look is unusually easy for it to describe. Its vocabulary fits it well.';
  if (L.I < -1.2) return 'Nothing new here. Learning from this look barely changed how it sees the past.';
  if (st.look === frames.length) return 'The year is over. It ends with ' + st.memories.length + ' memories and a vocabulary built from nothing.';
  return 'An ordinary look for it now.';
}
function readouts() {
  HOST.classList.toggle('fresh', st.look === 0 && !running);
  $('vLook').textContent = st.look.toLocaleString('en-US');
  $('vLookS').textContent = 'of ' + frames.length.toLocaleString('en-US');
  $('progBar').style.width = (100 * st.look / Math.max(1, frames.length)) + '%';
  const L = st.last;
  if (!L) { $('vBits').textContent = $('vI').textContent = $('vB').textContent = '–'; $('vBitsS').textContent = 'vs. raw'; $('say').textContent = sayLine(); return; }
  $('vBits').textContent = L.kb.toFixed(1) + ' kB';
  const save = (1 - L.kb / L.kb0) * 100;
  $('vBitsS').textContent = save >= 0.05 ? save.toFixed(1) + '% under raw (' + L.kb0.toFixed(1) + ' kB)' : 'no smaller than raw yet';
  $('vI').textContent = (L.I >= 0 ? '+' : '−') + Math.abs(L.I).toFixed(1);
  $('vB').textContent = (L.B >= 0 ? '+' : '−') + Math.abs(L.B).toFixed(1);
  $('say').textContent = sayLine();
  const dt = $('date'); dt.hidden = false; dt.textContent = fmtDate(L.frame.t);
}

function blankRebuild() { rvctx.fillStyle = '#ececec'; rvctx.fillRect(0, 0, rview.width, rview.height); }
// before the first look: picture 1, and how the untrained mind rebuilds it (no learning, so the life is unchanged)
async function showFirst() {
  await frameInto(wctx, frames[0], W, H);
  if (st.look || busy) return;   // it has already moved on
  prep(wctx.getImageData(0, 0, W, H).data); rview.style.opacity = 1; rebuild(); drawView();
  const dt = $('date'); dt.hidden = false; dt.textContent = fmtDate(frames[0].t);
}
let memDirty = false;
function drawMemories() {
  memDirty = false;
  const box = $('mems'); box.textContent = '';
  if (!st.memories.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = M.n < CHILDHOOD ? 'None yet. It keeps none in its first ' + CHILDHOOD + ' looks.' : 'None yet. The first can be kept when a month ends.'; box.appendChild(p); return; }
  for (const m of st.memories) {
    const b = document.createElement('button'); b.className = 'mem'; b.type = 'button'; b.setAttribute('aria-pressed', 'false');
    const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(m.thumb, 0, 0);
    const cap = document.createElement('div'); cap.className = 'c';
    const bt = document.createElement('b'); bt.textContent = fmtDate(m.frame.t).replace(/,? at.*|, \d+:\d+.*/, '');
    cap.append(bt, document.createElement('br'), 'Look ' + (m.look + 1) + '. Interest ' + m.I.toFixed(1) + ', beauty ' + m.B.toFixed(1));
    b.append(c, cap); b.title = b.ariaLabel = 'Memory: ' + bt.textContent + '. Look ' + (m.look + 1) + ', interest ' + m.I.toFixed(1) + ', beauty ' + m.B.toFixed(1);
    b.addEventListener('click', () => {
      pause(); box.querySelectorAll('.mem').forEach(x => x.setAttribute('aria-pressed', 'false')); b.setAttribute('aria-pressed', 'true');
      vctx.drawImage(m.thumb, 0, 0, view.width, view.height); rview.style.opacity = .3;
      const dt = $('date'); dt.hidden = false; dt.textContent = 'Memory: ' + fmtDate(m.frame.t);
      $('say').textContent = 'A moment it kept. Press Play to go back to where it is now.';
      
    });
    box.appendChild(b);
  }
}

/* ---------- loop ---------- */
let running = false, busy = false, speed = 1, lastDraw = 0;
async function step() {
  if (st.look >= frames.length) return false;
  const f = frames[st.look];
  await frameInto(wctx, f, W, H);
  if (f.a + 1 < atlases.length) loadAtlas(f.a + 1).catch(() => {});
  if (f.a >= 1) release(f.a - 1);
  doLook(wctx.getImageData(0, 0, W, H).data, f);
  return true;
}
function render() {
  rview.style.opacity = 1; rebuild(); drawView(); readouts(); drawChart(); drawTemplates(); $('stepBtn').disabled = st.look >= frames.length;
  if (memDirty) drawMemories();
}
async function tick() {
  if (!running || busy) return;
  busy = true;
  try {
    const t0 = performance.now(), budget = speed >= 40 ? 40 : 1e9;
    let n = 0;
    do {
      const ok = await step(); if (!ok) { if (st.cand) commit(); pause(); break; }
      n++;
    } while (running && (speed >= 40 ? performance.now() - t0 < budget : n < 1));
  } catch (e) { $('loadNote').textContent = 'A sheet of photos failed to load. Press Play to try again.'; pause(); }
  finally { busy = false; }
  render();
  if (running) setTimeout(() => requestAnimationFrame(tick), speed >= 40 ? 0 : 1000 / (2.5 * speed));
}
async function stepOnce() {
  if (busy || !man) return;
  if (running) pause();
  if (st.look >= frames.length) return;
  busy = true;
  try { await step(); } catch (e) { $('loadNote').textContent = 'A sheet of photos failed to load. Try again.'; }
  finally { busy = false; }
  if (st.look >= frames.length && st.cand) commit();
  pause(); render();
}
function play() { if (st.look >= frames.length) restart(); running = true; $('play').textContent = 'Pause'; HOST.classList.remove('fresh'); requestAnimationFrame(tick); }
function pause() { running = false; $('play').textContent = st.look >= frames.length ? 'Play again' : st.look === 0 ? 'Start' : 'Play'; }
async function restart() {
  pause(); fresh();
  for (let i = 1; i < atlases.length; i++) release(i);
  $('date').hidden = true; memDirty = true; drawMemories(); readouts(); drawChart(); drawTemplates(); blankRebuild();
  $('play').textContent = 'Start'; $('stepBtn').disabled = false; HOST.classList.add('fresh');
  await showFirst();
}

$('play').addEventListener('click', () => running ? pause() : play());
$('stepBtn').addEventListener('click', stepOnce);
$('restart').addEventListener('click', restart);
$('ovSel').addEventListener('change', () => {
  overlay = $('ovSel').value;
  $('ovNote').textContent = overlay === 'surprise' ? 'Pink: where it was most surprised' : overlay === 'focus' ? 'Bright: the patches it studied' : '';
  if (st.last) drawView();
});
document.querySelectorAll('[data-speed]').forEach(b => b.addEventListener('click', () => {
  speed = +b.dataset.speed; document.querySelectorAll('[data-speed]').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
}));
let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(drawChart, 120); });

let started = false;
window.initOrganism = async () => {
  if (started) { drawChart(); return; } started = true;
  fresh(); drawChart(); drawTemplates(); blankRebuild();
  try {
    const r = await fetch(BASE + 'manifest.json'); man = await r.json();
    atlases = man.atlases.map(a => ({ file: a.file, count: a.count })); frames = man.frames;
    loadNote();
    const d0 = fmtDate(frames[0].t).split(' at')[0], d1 = fmtDate(frames[frames.length - 1].t).split(' at')[0];
    $('credit').textContent = 'Photos: PhenoCam Network, site snodgrass1. ' + frames.length.toLocaleString('en-US') + ' frames, ' + d0 + ' to ' + d1 + '.';
    await showFirst();
    $('load').hidden = true; $('play').disabled = false; $('restart').disabled = false; $('stepBtn').disabled = false;
    readouts(); drawChart();
  } catch (e) {
    $('load').textContent = 'The photos could not be loaded.';
  }
};
window.orgPause = () => { if (running) pause(); };
}
