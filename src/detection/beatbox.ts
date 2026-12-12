/**
 * Mouth drums ("beatbox") → drum hits on the beat grid. No AI: fixed rules.
 *
 *  1. Onsets: spectral flux (how much the sound's spectrum jumps up) with an adaptive threshold.
 *  2. Kind of hit: the spectrum just after each onset. Low and dull = kick ("b", "dum"),
 *     very high and hissy = hi-hat ("ts", "t"), in between / broad = snare ("k", "pf", "psh").
 *     When there are enough hits they are grouped by brightness first, so a dull or bright microphone still works.
 *  3. Speed: the onset curve's autocorrelation (a gentle preference for normal speeds), then every hit is snapped
 *     to the nearest quarter beat, counted from the first hit.
 * The pitched note finder (YIN / Basic Pitch) cannot do this: mouth drums have no pitch, so it skipped them.
 */

export interface BeatHit {
  pitch: number; // General MIDI drum: 36 kick, 38 snare, 42 closed hat, 46 open hat
  step: number; // quarter beats from the first hit
  velocity: number; // 0.4..1
  time: number; // seconds in the recording (for checks)
  centroid: number; // Hz
}

export interface BeatResult {
  hits: BeatHit[];
  tempo: number; // the speed the beat was made at
  bars: number;
}

const FFT = 1024;
const HOP = 256;

/** In-place radix-2 FFT (re, im of length n, n a power of 2). */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

const hann = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT));

function spectrum(x: Float32Array, start: number): Float64Array {
  const re = new Float64Array(FFT);
  const im = new Float64Array(FFT);
  for (let i = 0; i < FFT; i++) re[i] = (x[start + i] ?? 0) * hann[i];
  fft(re, im);
  const mag = new Float64Array(FFT / 2);
  for (let k = 0; k < FFT / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
  return mag;
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

/** Mono samples of an AudioBuffer-like object. */
export function mixDown(audio: { numberOfChannels: number; length: number; getChannelData(c: number): Float32Array }): Float32Array {
  if (audio.numberOfChannels === 1) return audio.getChannelData(0);
  const out = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const d = audio.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += d[i] / audio.numberOfChannels;
  }
  return out;
}

export interface BeatboxOptions {
  /** 0..1: higher = only clear, loud hits count. */
  sensitivity?: number;
  /** Use this speed instead of finding one. */
  tempo?: number;
}

export function detectBeats(x: Float32Array, sr: number, opts: BeatboxOptions = {}): BeatResult {
  const frames = Math.max(0, Math.floor((x.length - FFT) / HOP));
  if (frames < 4) return { hits: [], tempo: opts.tempo ?? 100, bars: 1 };

  // --- 1. onset curve (log-magnitude spectral flux) and loudness per frame ---
  const flux = new Float64Array(frames);
  const rms = new Float64Array(frames);
  let prev: Float64Array | null = null;
  for (let f = 0; f < frames; f++) {
    const mag = spectrum(x, f * HOP);
    let s = 0;
    for (let k = 1; k < mag.length; k++) {
      const v = Math.log1p(100 * mag[k]);
      if (prev) s += Math.max(0, v - prev[k]);
      mag[k] = v;
    }
    flux[f] = s;
    prev = mag;
    let e = 0;
    for (let i = 0; i < HOP; i++) e += (x[f * HOP + i] ?? 0) ** 2;
    rms[f] = Math.sqrt(e / HOP);
  }
  const peakRms = Math.max(...rms);
  const noiseFloor = median([...rms]) * 1.5;
  const sens = opts.sensitivity ?? 0.5;

  // Adaptive threshold: a local median plus a share of the loudest jump; hits closer than 70 ms are one hit.
  const maxFlux = Math.max(...flux);
  const W = Math.round((0.15 * sr) / HOP);
  const minGap = Math.round((0.07 * sr) / HOP);
  const onsets: number[] = [];
  for (let f = 1; f < frames - 1; f++) {
    if (flux[f] < flux[f - 1] || flux[f] < flux[f + 1]) continue;
    const local = median(Array.from(flux.subarray(Math.max(0, f - W), Math.min(frames, f + W + 1))));
    const thr = local * 1.4 + maxFlux * (0.06 + 0.18 * sens);
    if (flux[f] < thr) continue;
    // Loud enough above the room noise (a few frames later, where the hit is).
    const loud = Math.max(...rms.subarray(f, Math.min(frames, f + 4)));
    if (loud < Math.max(noiseFloor, peakRms * (0.04 + 0.12 * sens))) continue;
    if (onsets.length && f - onsets[onsets.length - 1] < minGap) {
      if (flux[f] > flux[onsets[onsets.length - 1]]) onsets[onsets.length - 1] = f;
      continue;
    }
    onsets.push(f);
  }
  if (!onsets.length) return { hits: [], tempo: opts.tempo ?? 100, bars: 1 };

  // --- 2. what kind of hit ---
  const binHz = sr / FFT;
  const feats = onsets.map((f) => {
    // Only what is new at the hit: the spectrum minus the one just before it (a kick still ringing under a
    // hi-hat, or steady room noise, must not decide the kind).
    const now = spectrum(x, f * HOP);
    const before = spectrum(x, Math.max(0, (f - 4) * HOP));
    const mag = now.map((v, k) => Math.max(0, v - before[k] * 1.1));
    let low = 0;
    let mid = 0;
    let high = 0;
    let sum = 0;
    let wsum = 0;
    for (let k = 1; k < mag.length; k++) {
      const hz = k * binHz;
      const p = mag[k] * mag[k];
      if (hz < 250) low += p;
      else if (hz < 3500) mid += p;
      else high += p;
      sum += p;
      wsum += p * hz;
    }
    const tot = sum || 1;
    // How long it rings (frames until it drops 18 dB): long + bright = open hi-hat.
    // (the onset frame's window starts up to 4 hops before the hit itself, so count from the loudest frame)
    let top = f;
    for (let g = f; g < Math.min(frames, f + 5); g++) if (rms[g] > rms[top]) top = g;
    const peak = rms[top];
    const floor = Math.max(peak * 0.125, noiseFloor * 2);
    let len = 0;
    for (let g = top + 1; g < Math.min(frames, top + Math.round((0.5 * sr) / HOP)); g++) {
      if (rms[g] < floor) break;
      len++;
    }
    return { f, low: low / tot, high: high / tot, mid: mid / tot, centroid: wsum / tot, seconds: (len * HOP) / sr, loud: Math.max(...rms.subarray(f, Math.min(frames, f + 4))) };
  });

  const absolute = (c: (typeof feats)[number]) => (c.low > 0.45 || c.centroid < 700 ? 36 : c.high > 0.5 && c.low < 0.12 && c.centroid > 6000 ? 42 : 38);
  let kinds: number[] = feats.map(absolute);
  // Relative grouping by brightness (3 groups) when there are enough hits and the groups really differ.
  if (feats.length >= 6) {
    const lc = feats.map((c) => Math.log2(Math.max(50, c.centroid)));
    const sorted = [...lc].sort((a, b) => a - b);
    const lo = sorted[0];
    const hi = sorted[sorted.length - 1];
    let means = [lo, (lo + hi) / 2, hi];
    let group = lc.map(() => 0);
    for (let it = 0; it < 20; it++) {
      group = lc.map((v) => means.reduce((best, m, i) => (Math.abs(v - m) < Math.abs(v - means[best]) ? i : best), 0));
      means = means.map((m, i) => {
        const vs = lc.filter((_, j) => group[j] === i);
        return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : m;
      });
    }
    const spread = means[2] - means[0];
    if (spread > 1.2) {
      // lowest group = kick, highest = hat, middle = snare; a middle group that sits next to one end joins it.
      // (but the top group is only a hi-hat if it is really hissy, and the bottom one only a kick if it is really dull:
      // a beat of only "b" and "k" has no hi-hat)
      const label = [means[0] < Math.log2(1500) ? 36 : 38, 38, means[2] > Math.log2(6000) ? 42 : 38];
      if (means[1] - means[0] < 0.5) label[1] = label[0];
      else if (means[2] - means[1] < 0.5) label[1] = label[2];
      kinds = group.map((g, i) => {
        const l = label[g];
        // the absolute rule still wins for a clearly low or clearly hissy sound
        const a = absolute(feats[i]);
        return a === 36 && feats[i].low > 0.6 ? 36 : a === 42 && feats[i].high > 0.7 ? 42 : l;
      });
    }
  }
  kinds = kinds.map((k, i) => (k === 42 && feats[i].seconds > 0.18 ? 46 : k));

  // --- 3. speed and grid ---
  // Each speed is scored by how well the hits sit on its half-beat grid (best phase, a little timing slack),
  // times a gentle preference for normal speeds. Double speed fits as well as the real one, so the preference decides.
  const times = onsets.map((f) => (f * HOP) / sr);
  const weights = feats.map((c) => c.loud);
  const phaseFor = (period: number) => {
    let cx = 0;
    let cy = 0;
    times.forEach((t, i) => {
      const a = (2 * Math.PI * t) / period;
      cx += weights[i] * Math.cos(a);
      cy += weights[i] * Math.sin(a);
    });
    const ph = (Math.atan2(cy, cx) / (2 * Math.PI)) * period;
    return ((ph % period) + period) % period;
  };
  let tempo = opts.tempo ?? 0;
  if (!tempo) {
    let best = 100;
    let bestScore = -Infinity;
    for (let bpm = 60; bpm <= 180; bpm += 0.5) {
      const period = 60 / bpm / 2;
      const ph = phaseFor(period);
      let fit = 0;
      times.forEach((t, i) => {
        const r = (((t - ph) % period) + period) % period;
        const err = Math.min(r, period - r);
        fit += weights[i] * Math.exp(-0.5 * (err / 0.025) ** 2);
      });
      const score = fit * Math.exp(-0.5 * (Math.log2(bpm / 100) / 0.5) ** 2);
      if (score > bestScore) [best, bestScore] = [bpm, score];
    }
    tempo = Math.round(best);
  }
  const stepSec = 60 / tempo / 4;
  const phase = phaseFor(stepSec * 2);
  const rawSteps = times.map((t) => Math.round((t - phase) / stepSec));
  const first = Math.min(...rawSteps);
  const loudest = Math.max(...feats.map((c) => c.loud)) || 1;
  const hits: BeatHit[] = [];
  const taken = new Set<string>();
  onsets.forEach((f, i) => {
    const step = rawSteps[i] - first;
    const key = `${kinds[i]}@${step}`;
    if (taken.has(key)) return;
    taken.add(key);
    hits.push({ pitch: kinds[i], step, velocity: Math.min(1, 0.4 + 0.6 * (feats[i].loud / loudest)), time: (f * HOP) / sr, centroid: Math.round(feats[i].centroid) });
  });
  const lastStep = hits.length ? Math.max(...hits.map((h) => h.step)) : 0;
  return { hits, tempo, bars: Math.max(1, Math.ceil((lastStep + 1) / 16)) };
}
