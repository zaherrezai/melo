/*
 * Syllable note finder for hummed / sung recordings ("careful" mode).
 *
 * Idea: in a hum almost every bump of the loudness curve is one sung note.
 * "di-rid" = two bumps joined by a shallow dip, "did" = one bump between gaps.
 * So notes are found from loudness bumps FIRST, and the pitch of each bump comes after,
 * from four independent pitch methods that vote:
 *   1. YIN on the 70-1200 Hz band (period in the time domain)
 *   2. harmonic sieve (which F0 explains the spectrum peaks as f, 2f, 3f ...)
 *   3. spacing between neighbouring harmonic peaks
 *   4. cepstrum (ripple of the log spectrum; finds F0 even when the fundamental is weak,
 *      which fixes "one octave too high" errors)
 * A Viterbi path over semitones joins the votes with pitch continuity and a singer-range prior.
 * A bump without a clear pitch is NOT dropped: it borrows weaker evidence and gets low confidence.
 *
 * No trained model, no dependencies. Input: AudioBuffer (any rate, resampled internally to 16 kHz).
 * Output: TrackedNote[] like the other trackers, plus confidence / joined / pitchSource.
 */

const SR = 16000;
const HOP = 80;                 // 5 ms analysis frames
const FMIN = 70, FMAX = 700;
const MIDI_LO = 36, MIDI_HI = 79;
const RANGE_SD = 10;            // semitones, width of the singer-range prior
const JUMP_COST = 0.5;          // Viterbi cost per semitone between frames
const BUMP_PROM_DB = 3;         // a bump must rise this much above the dip before it
const BUMP_FLOOR_DB = -26;      // and reach this level (dB under the loud parts)
const SILENT_DB = -28;          // dip lower than this = a real gap ("did . did")

// ---------------------------------------------------------------- small helpers
const midiOf = (f) => 69 + 12 * Math.log2(f / 440);
const hzOf = (m) => 440 * Math.pow(2, (m - 69) / 12);
function median(a) {
  if (!a.length) return NaN;
  const s = Float64Array.from(a).sort();
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
function percentile(a, p) {
  const s = Float64Array.from(a).sort();
  const i = (s.length - 1) * p / 100, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
const hann = (n) => { const w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); return w; };

// in-place iterative radix-2 FFT (re, im length = power of two)
function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function toMono16k(buffer) {
  const ch = buffer.numberOfChannels, len = buffer.length, sr = buffer.sampleRate;
  const mono = new Float64Array(len);
  for (let c = 0; c < ch; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < len; i++) mono[i] += d[i] / ch; }
  if (sr === SR) return mono;
  // linear resampling after a crude box low-pass (enough for < 4 kHz analysis)
  const ratio = sr / SR, k = Math.max(1, Math.round(ratio));
  const out = new Float64Array(Math.floor(len / ratio));
  for (let i = 0; i < out.length; i++) {
    const c = i * ratio, a = Math.floor(c);
    let s = 0, m = 0;
    for (let j = a; j < a + k && j < len; j++) { s += mono[j]; m++; }
    out[i] = m ? s / m : 0;
  }
  return out;
}

// zero-phase band-pass of the whole signal through one big FFT (soft 20 / 200 Hz edges)
function band(x, lo, hi) {
  let n = 1; while (n < x.length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(x);
  fft(re, im);
  for (let k = 0; k <= n / 2; k++) {
    const f = k * SR / n;
    const g = Math.min(1, Math.max(0, Math.min((f - lo + 20) / 20, (hi + 200 - f) / 200)));
    re[k] *= g; im[k] *= g;
    if (k > 0 && k < n / 2) { re[n - k] *= g; im[n - k] *= g; }
  }
  fft(re, im, true);
  return re.subarray(0, x.length);
}

// ---------------------------------------------------------------- pitch methods
function yin(x, off, thresh = 0.3) {
  const W = 640, tmin = Math.floor(SR / FMAX), tmax = Math.floor(SR / FMIN), L = W - tmax;
  const d = new Float64Array(tmax + 1);
  for (let t = 1; t <= tmax; t++) {
    let s = 0;
    for (let i = 0; i < L; i++) { const v = x[off + i] - x[off + i + t]; s += v * v; }
    d[t] = s;
  }
  const dn = new Float64Array(tmax + 1); dn[0] = 1;
  let cm = 0;
  for (let t = 1; t <= tmax; t++) { cm += d[t]; dn[t] = d[t] * t / (cm + 1e-12); }
  let t = -1;
  for (let k = tmin; k <= tmax; k++) if (dn[k] < thresh) { t = k; break; }
  if (t < 0) { t = tmin; for (let k = tmin; k <= tmax; k++) if (dn[k] < dn[t]) t = k; }
  while (t + 1 <= tmax && dn[t + 1] < dn[t]) t++;
  const ap = dn[t];
  let tf = t;
  if (t >= 1 && t < tmax) { const a = dn[t - 1], b = dn[t], c = dn[t + 1]; tf = t + 0.5 * (a - c) / (a - 2 * b + c + 1e-12); }
  return [SR / tf, ap];
}

const NFFT = 4096, WIN = 1024, HANN = hann(WIN);
// magnitude spectrum of x[off .. off+1024) zero-padded to 4096
function spectrum(x, off) {
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  for (let i = 0; i < WIN && off + i < x.length; i++) re[i] = x[off + i] * HANN[i];
  fft(re, im);
  const X = new Float64Array(NFFT / 2 + 1);
  for (let k = 0; k <= NFFT / 2; k++) X[k] = Math.hypot(re[k], im[k]);
  return X;
}

function peaksOf(X, maxf = 3000, floorDb = -30, keep = 12) {
  let mx = 0; for (const v of X) if (v > mx) mx = v;
  const db = (k) => 20 * Math.log10(X[k] / (mx + 1e-12) + 1e-12);
  const out = [], kmax = Math.floor(maxf * NFFT / SR);
  for (let k = 2; k < kmax; k++) {
    if (X[k] > X[k - 1] && X[k] >= X[k + 1]) {
      const b = db(k);
      if (b <= floorDb) continue;
      const a = db(k - 1), c = db(k + 1), p = 0.5 * (a - c) / (a - 2 * b + c + 1e-12);
      out.push([(k + p) * SR / NFFT, b - 0.25 * (a - c) * p]);
    }
  }
  out.sort((u, v) => v[1] - u[1]);
  return out.slice(0, keep);
}

function sieve(peaks) {
  if (!peaks.length) return [];
  const cands = new Set();
  for (const [f] of peaks) for (let h = 1; h <= 6; h++) { const c = f / h; if (c >= FMIN && c <= FMAX) cands.add(Math.round(c * 10) / 10); }
  const w = peaks.map(([, db]) => Math.pow(10, db / 20)), tot = w.reduce((a, b) => a + b, 0);
  const res = [];
  for (const c of cands) {
    let expl = 0, hits = 0, num = 0, den = 0;
    peaks.forEach(([f], i) => {
      const hr = Math.round(f / c);
      if (hr >= 1 && Math.abs(1200 * Math.log2((f / c) / hr)) < 35) { expl += w[i]; hits++; num += f * hr * w[i]; den += hr * hr * w[i]; }
    });
    const nh = Math.min(Math.floor(3000 / c), 14), missing = Math.max(nh - hits, 0);
    const s = expl / tot - 0.025 * missing;
    if (hits >= 2 || (hits === 1 && expl / tot > 0.8)) res.push([num / den, s, hits]);
  }
  res.sort((a, b) => b[1] - a[1]);
  const out = [];
  for (const r of res) { if (out.every((o) => Math.abs(1200 * Math.log2(r[0] / o[0])) > 50)) out.push(r); if (out.length === 4) break; }
  return out;
}

function spacing(peaks) {
  const fs = peaks.filter(([, db]) => db > -25).map(([f]) => f).sort((a, b) => a - b);
  if (fs.length < 2) return 0;
  const d = []; for (let i = 1; i < fs.length; i++) if (fs[i] - fs[i - 1] > FMIN * 0.9) d.push(fs[i] - fs[i - 1]);
  return d.length ? median(d) : 0;
}

function cepstrum(X) {
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  const kmax = Math.floor(4000 * NFFT / SR);
  let mean = 0; for (let k = 0; k <= kmax; k++) mean += Math.log(X[k] + 1e-6); mean /= kmax + 1;
  for (let k = 0; k <= NFFT / 2; k++) {
    const v = (k <= kmax ? Math.log(X[k] + 1e-6) : mean) - mean;
    re[k] = v; if (k > 0 && k < NFFT / 2) re[NFFT - k] = v;
  }
  fft(re, im, true);
  const q0 = Math.floor(SR / FMAX), q1 = Math.floor(SR / FMIN);
  const seg = re.subarray(q0, q1);
  let j = 0; for (let i = 1; i < seg.length; i++) if (seg[i] > seg[j]) j = i;
  const med = median(seg); let sd = 0; for (const v of seg) sd += (v - med) ** 2; sd = Math.sqrt(sd / seg.length);
  // python version uses np.std (around the mean); close enough for a prominence score
  let mu = 0; for (const v of seg) mu += v; mu /= seg.length; let sd2 = 0; for (const v of seg) sd2 += (v - mu) ** 2; sd2 = Math.sqrt(sd2 / seg.length);
  const prom = (seg[j] - med) / (sd2 + 1e-9);
  let q = j + q0;
  if (q >= 1 && q < NFFT - 1) { const a = re[q - 1], b = re[q], c = re[q + 1]; q = q + 0.5 * (a - c) / (a - 2 * b + c + 1e-12); }
  return [SR / q, prom];
}

// ---------------------------------------------------------------- main
export function syllableNotes(buffer, opts = {}) {
  const x = toMono16k(buffer);
  if (x.length < 4096) return [];
  const xl = band(x, 70, 1200);
  const n = Math.floor((x.length - 2048) / HOP);
  if (n < 10) return [];

  // voice-band level per frame
  const dbl = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < 400; k++) { const v = xl[i * HOP + k]; s += v * v; } dbl[i] = 20 * Math.log10(Math.sqrt(s / 400) + 1e-9); }
  const ref = percentile(dbl, 95);

  const fYin = new Float64Array(n), ap = new Float64Array(n).fill(1);
  const fSieve = new Float64Array(n), sSieve = new Float64Array(n), fSpace = new Float64Array(n);
  const fCep = new Float64Array(n), pCep = new Float64Array(n), hf = new Float64Array(n);
  const sieveAll = new Array(n);
  for (let i = 0; i < n; i++) {
    sieveAll[i] = [];
    if (dbl[i] < ref - 35) continue;
    [fYin[i], ap[i]] = yin(xl, i * HOP);
    const X = spectrum(x, i * HOP);
    let tot = 0, high = 0; const k2 = Math.floor(2000 * NFFT / SR);
    for (let k = 0; k < X.length; k++) { const p = X[k] * X[k]; tot += p; if (k > k2) high += p; }
    hf[i] = high / (tot + 1e-12);
    const pk = peaksOf(X);
    const sv = sieve(pk); sieveAll[i] = sv;
    if (sv.length) { fSieve[i] = sv[0][0]; sSieve[i] = sv[0][1]; }
    fSpace[i] = spacing(pk);
    [fCep[i], pCep[i]] = cepstrum(X);
    if (opts.onProgress && i % 200 === 0) opts.onProgress(i / n * 0.8);
  }

  // voicing probability
  const lvl = new Float64Array(n), pv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    lvl[i] = Math.min(1, Math.max(0, (dbl[i] - (ref - 30)) / 20));
    const per = Math.min(1, Math.max(0, (0.5 - ap[i]) / 0.4));
    const har = Math.min(1, Math.max(0, sSieve[i] / 0.7));
    const nothiss = Math.min(1, Math.max(0, (0.6 - hf[i]) / 0.35));
    pv[i] = lvl[i] * (0.45 * per + 0.35 * har + 0.2) * (0.4 + 0.6 * nothiss);
  }

  // singer-range prior from frames with a clear cepstrum
  const rel = []; for (let i = 0; i < n; i++) if (pCep[i] > 4 && lvl[i] > 0.5) rel.push(midiOf(fCep[i]));
  const centre = rel.length > 10 ? median(rel) : 55;

  // ---- Viterbi over semitone states (+ unvoiced state 0)
  const S = MIDI_HI - MIDI_LO + 2;
  const obs = new Float64Array(S);
  let dp = new Float64Array(S), nd = new Float64Array(S);
  const back = new Int16Array(n * S);
  const trans = (a, b) => {                 // a -> b
    if (a === 0 && b === 0) return 0;
    if (a === 0 || b === 0) return -2;
    const j = Math.abs(a - b); return -JUMP_COST * j - (j > 0 ? 2 : 0);
  };
  const fillObs = (i) => {
    obs.fill(-12, 1);
    const add = (f, weight) => {
      if (!(f > 0)) return;
      const m = midiOf(f);
      for (const [oc, ow] of [[0, 1], [-12, 0.55], [12, 0.45]]) for (let s = 1; s < S; s++) {
        const d = (MIDI_LO + s - 1) - (m + oc);
        const v = Math.log(weight * ow * Math.exp(-0.5 * (d / 0.45) ** 2) + 1e-6);
        if (v > obs[s]) obs[s] = v;
      }
    };
    add(fYin[i], Math.max(0.05, 1 - ap[i]));
    for (const c of sieveAll[i].slice(0, 3)) add(c[0], Math.max(0.05, c[1]));
    if (fSpace[i]) add(fSpace[i], 0.3);
    if (pCep[i] > 3) add(fCep[i], Math.min(1, (pCep[i] - 2) / 4));
    for (let s = 1; s < S; s++) obs[s] += Math.log(pv[i] + 1e-3) - 0.5 * (((MIDI_LO + s - 1) - centre) / RANGE_SD) ** 2;
    obs[0] = Math.log(1 - pv[i] + 1e-3) - 1;
  };
  fillObs(0); dp.set(obs);
  for (let i = 1; i < n; i++) {
    fillObs(i);
    for (let b = 0; b < S; b++) {
      let best = -Infinity, bi = 0;
      for (let a = 0; a < S; a++) { const v = dp[a] + trans(a, b); if (v > best) { best = v; bi = a; } }
      nd[b] = best + obs[b]; back[i * S + b] = bi;
    }
    [dp, nd] = [nd, dp];
  }
  const path = new Int16Array(n);
  let bi = 0; for (let s = 1; s < S; s++) if (dp[s] > dp[bi]) bi = s;
  path[n - 1] = bi;
  for (let i = n - 1; i > 0; i--) path[i - 1] = back[i * S + path[i]];
  const pstate = Array.from(path, (p) => (p > 0 ? MIDI_LO + p - 1 : 0));

  // fine pitch per frame: the candidate nearest the chosen state (octave-folded)
  const fBest = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!pstate[i]) continue;
    const cs = [fYin[i], ...sieveAll[i].slice(0, 3).map((c) => c[0]), fSpace[i]];
    if (pCep[i] > 3) cs.push(fCep[i]);
    let best = null;
    for (const c of cs) {
      if (!(c > 0)) continue;
      let m = midiOf(c); m += 12 * Math.round((pstate[i] - m) / 12);
      if (Math.abs(m - pstate[i]) < 0.6 && (best === null || Math.abs(m - pstate[i]) < Math.abs(best - pstate[i]))) best = m;
    }
    fBest[i] = hzOf(best ?? pstate[i]);
  }

  // ---- loudness bumps (2.5 ms envelope of the voice band)
  const xe = xl;
  const eh = 40, m = Math.floor(xe.length / eh) - 10;
  let d = new Float64Array(m);
  for (let i = 0; i < m; i++) { let s = 0; for (let k = 0; k < 240; k++) { const v = xe[i * eh + k] || 0; s += v * v; } d[i] = 20 * Math.log10(Math.sqrt(s / 240) + 1e-9); }
  const kw = hann(9); const ks = kw.reduce((a, b) => a + b, 0);
  const sm = new Float64Array(m);
  for (let i = 0; i < m; i++) { let s = 0; for (let k = -4; k <= 4; k++) { const j = i + k; if (j >= 0 && j < m) s += d[j] * kw[k + 4]; } sm[i] = s / ks; }
  const eref = percentile(sm, 97);
  for (let i = 0; i < m; i++) sm[i] -= eref;
  d = sm;
  const minIn = (a, b) => { let j = a; for (let k = a; k < b; k++) if (d[k] < d[j]) j = k; return j; };
  const W = 12, keep = [];
  for (let i = W; i < m - W; i++) {
    let isMax = d[i] > BUMP_FLOOR_DB;
    for (let k = i - W; k <= i + W && isMax; k++) if (d[k] > d[i]) isMax = false;
    if (!isMax) continue;
    if (keep.length && keep[keep.length - 1] === i - 1) continue;    // flat top
    const lo = keep.length ? keep[keep.length - 1] : 0;
    if (!keep.length || d[i] - d[minIn(lo, i)] >= BUMP_PROM_DB) keep.push(i);
    else if (d[i] > d[keep[keep.length - 1]]) keep[keep.length - 1] = i;
  }
  const segs = [];
  keep.forEach((i, j) => {
    const lo = j ? keep[j - 1] : Math.max(0, i - 80);
    const hi = j + 1 < keep.length ? keep[j + 1] : Math.min(m - 1, i + 120);
    const dl = minIn(lo, i), dr = i + (minIn(i, hi) - i);
    let a = dl;
    if (d[dl] < SILENT_DB) { a = i; while (a > dl && d[a] > d[i] - 15) a--; }
    let b = dr;
    if (d[dr] < SILENT_DB) { b = i; while (b < dr && d[b] > d[i] - 15) b++; }
    let fa = Math.min(Math.floor(a * eh / HOP), n - 2), fb = Math.min(Math.max(Math.floor(a * eh / HOP) + 4, Math.floor(b * eh / HOP)), n - 1);
    const st = pstate.slice(fa, fb).filter((v) => v > 0);
    let mid = 0, source = 'path';
    if (st.length) mid = Math.round(median(st));
    else {
      source = 'weak';
      const c = [];
      for (let k = fa; k < fb; k++) { if (fYin[k] > 0 && ap[k] < 0.6) c.push(midiOf(fYin[k])); if (fCep[k] > 0 && pCep[k] > 2) c.push(midiOf(fCep[k])); }
      mid = c.length ? Math.round(median(c)) : 0;
    }
    segs.push({ fa, fb, mid, source, joined: j > 0 && d[dl] >= SILENT_DB, level: Math.pow(10, d[i] / 20) });
  });

  // ---- one note per bump
  const pcOf = (arr, a, b, ok) => {
    const v = []; for (let k = a; k < b; k++) if (arr[k] > 0 && (!ok || ok(k))) v.push(midiOf(arr[k]));
    return v.length ? ((Math.round(median(v)) % 12) + 12) % 12 : null;
  };
  const notes = segs.map((s, si) => {
    let { mid } = s;
    if (!mid) {
      const nb = segs.slice(Math.max(0, si - 2), si + 3).map((q) => q.mid).filter((v) => v > 0);
      mid = nb.length ? Math.round(median(nb)) : Math.round(centre);
    }
    const len = s.fb - s.fa, cut = Math.floor(len / 5);
    const a = s.fa + cut, b = s.fb - cut > a ? s.fb - cut : s.fb;
    const fb = []; for (let k = a; k < b; k++) if (fBest[k] > 0) fb.push(fBest[k]);
    const fm = fb.length ? median(fb) : hzOf(mid);
    const mf = midiOf(fm), q = Math.round(mf), cents = (mf - q) * 100;
    const votes = [pcOf(fYin, a, b), pcOf(fSieve, a, b), pcOf(fSpace, a, b), pcOf(fCep, a, b, (k) => pCep[k] > 3)];
    const agree = votes.filter((v) => v === ((q % 12) + 12) % 12).length / 4;
    const harm = Math.min(1, Math.max(0, median(Array.from(sSieve.subarray(a, b))) / 0.7 || 0));
    const env = Math.min(1, Math.max(0, median(Array.from(lvl.subarray(a, b))) || 0));
    const durS = (s.fb - s.fa) * HOP / SR;
    const durp = Math.min(1, Math.max(0, (durS - 0.03) / 0.09));
    const tuning = Math.min(1, Math.max(0, 1 - (Math.abs(cents) - 25) / 25));
    let conf = (0.25 * agree + 0.2 * harm + 0.15 * env + 0.2 * durp + 0.2 * tuning);
    if (s.source === 'weak') conf *= 0.6;
    return {
      startTimeSeconds: s.fa * HOP / SR,
      durationSeconds: durS,
      pitchMidi: q,
      pitchFloat: mf,
      amplitude: s.level,
      confidence: Math.round(conf * 100) / 100,
      joined: s.joined,
      pitchSource: s.source,
    };
  });
  const maxL = Math.max(...notes.map((x) => x.amplitude), 1e-9);
  notes.forEach((x) => { x.amplitude = Math.min(1, x.amplitude / maxL); });
  opts.onProgress?.(1);
  return notes;
}
