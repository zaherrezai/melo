/**
 * Single-voice pitch tracking (YIN) tuned for humming and singing.
 * Humming is one voice, so a dedicated monophonic tracker is more reliable
 * than a polyphonic model. Output: raw notes in seconds.
 */

export interface TrackedNote {
  startTimeSeconds: number;
  durationSeconds: number;
  pitchMidi: number;
  amplitude: number;
  /** The sung pitch before rounding (after removing the singer's overall tuning offset). */
  pitchFloat?: number;
}

const MIN_HZ = 65;
const MAX_HZ = 1000;
const HOP_SECONDS = 0.01;
const YIN_THRESHOLD = 0.15;
const YIN_ACCEPT = 0.35; // fall back to the global minimum if it is clear enough
const MIN_NOTE_SECONDS = 0.08;
const GAP_FRAMES = 3; // unvoiced frames that end a note
const CHANGE_FRAMES = 5; // frames on a new pitch before a new note starts
const CHANGE_SEMITONES = 0.7;
const DIP_RATIO = 0.45; // loudness falls below this share of the note's peak…
const RISE_RATIO = 0.7; // …and rises back above this: a repeated note
const MIN_NOTE_FRAMES = 8;

function toMono(buffer: AudioBuffer): Float32Array {
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i] / buffer.numberOfChannels;
  }
  return out;
}

/** YIN pitch for one frame; returns Hz or 0 when unvoiced. */
function yin(frame: Float32Array, sampleRate: number, diff: Float32Array): number {
  const minTau = Math.floor(sampleRate / MAX_HZ);
  const maxTau = Math.min(diff.length - 1, Math.floor(sampleRate / MIN_HZ));
  const w = frame.length - maxTau;
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < w; i++) {
      const d = frame[i] - frame[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }
  // Cumulative mean normalized difference.
  diff[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    running += diff[tau];
    diff[tau] = running ? (diff[tau] * tau) / running : 1;
  }
  let best = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (diff[tau] < YIN_THRESHOLD) {
      while (tau + 1 <= maxTau && diff[tau + 1] < diff[tau]) tau++;
      best = tau;
      break;
    }
  }
  if (best < 0) {
    let min = Infinity;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (diff[tau] < min) {
        min = diff[tau];
        best = tau;
      }
    }
    if (min > YIN_ACCEPT) return 0;
  }
  // Parabolic interpolation for sub-sample accuracy.
  const a = diff[best - 1] ?? diff[best];
  const b = diff[best];
  const c = diff[best + 1] ?? diff[best];
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  return sampleRate / (best + (Math.abs(shift) < 1 ? shift : 0));
}

const median = (xs: number[]) => {
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

// ---------- pYIN (Mauch & Dixon 2014): many YIN thresholds -> pitch candidates with probabilities,
// then the most likely smooth pitch line (and voiced / unvoiced) over time, found with an HMM (Viterbi). ----------

const BIN_CENTS = 20; // pitch line resolution
const BETA: number[] = (() => {
  // Beta(2, 18) prior over the YIN threshold (mean 0.1), on 100 thresholds 0.01..1.
  const w: number[] = [];
  for (let i = 1; i <= 100; i++) {
    const x = i / 100;
    w.push(x * Math.pow(1 - x, 17));
  }
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / sum);
})();

/** Cumulative mean normalized difference of one frame (YIN steps 1-3) into diff[1..maxTau]. */
function cmndf(frame: Float32Array, sampleRate: number, diff: Float32Array): number {
  const maxTau = Math.min(diff.length - 1, Math.floor(sampleRate / MIN_HZ));
  const w = frame.length - maxTau;
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < w; i++) {
      const d = frame[i] - frame[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }
  diff[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    running += diff[tau];
    diff[tau] = running ? (diff[tau] * tau) / running : 1;
  }
  return maxTau;
}

/** Pitch candidates of one frame: [midi, probability][] (probabilities add up to at most 1). */
function pyinCandidates(diff: Float32Array, maxTau: number, sampleRate: number): [number, number][] {
  const minTau = Math.max(2, Math.floor(sampleRate / MAX_HZ));
  // Local minima (troughs) of the difference function.
  const troughs: number[] = [];
  for (let tau = minTau; tau < maxTau; tau++) if (diff[tau] < diff[tau - 1] && diff[tau] <= diff[tau + 1]) troughs.push(tau);
  if (!troughs.length) return [];
  let globalMin = troughs[0];
  for (const tr of troughs) if (diff[tr] < diff[globalMin]) globalMin = tr;
  const prob = new Map<number, number>();
  for (let i = 0; i < 100; i++) {
    const thr = (i + 1) / 100;
    const first = troughs.find((tr) => diff[tr] < thr);
    if (first !== undefined) prob.set(first, (prob.get(first) ?? 0) + BETA[i]);
    else prob.set(globalMin, (prob.get(globalMin) ?? 0) + BETA[i] * 0.01); // no dip under this threshold: a small chance for the best one
  }
  const out: [number, number][] = [];
  for (const [tau, p] of prob) {
    const a = diff[tau - 1];
    const b = diff[tau];
    const c = diff[tau + 1];
    const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
    const hz = sampleRate / (tau + (Math.abs(shift) < 1 ? shift : 0));
    out.push([69 + 12 * Math.log2(hz / 440), p]);
  }
  return out;
}

/** The most likely pitch line (fractional MIDI, or null = no voice) for frames of candidates. */
function viterbiLine(cands: [number, number][][], silent: boolean[]): (number | null)[] {
  const lo = 69 + 12 * Math.log2(MIN_HZ / 440);
  const nb = Math.ceil(((69 + 12 * Math.log2(MAX_HZ / 440) - lo) * 100) / BIN_CENTS) + 1;
  const binOf = (m: number) => Math.round(((m - lo) * 100) / BIN_CENTS);
  const JUMP = 15; // bins one frame can move (3 semitones in 10 ms)
  const trans: number[] = [];
  let tsum = 0;
  for (let d = -JUMP; d <= JUMP; d++) {
    trans.push(JUMP + 1 - Math.abs(d));
    tsum += JUMP + 1 - Math.abs(d);
  }
  const logT = trans.map((v) => Math.log(v / tsum));
  const STAY = Math.log(0.99);
  const SWITCH = Math.log(0.01);
  const T = cands.length;
  const S = 2 * nb; // [0, nb) voiced, [nb, 2nb) unvoiced
  let prev = new Float64Array(S).fill(-Math.log(S));
  const back: Int32Array[] = [];
  const obs = new Float64Array(S);
  for (let t = 0; t < T; t++) {
    // Observation: a voiced bin is as likely as the candidates in it; unvoiced shares what is left.
    const pv = new Float64Array(nb);
    let total = 0;
    if (!silent[t])
      for (const [m, p] of cands[t]) {
        const b = binOf(m);
        if (b < 0 || b >= nb) continue;
        pv[b] += p;
        total += p;
      }
    const unv = Math.max(1e-6, 1 - total) / nb;
    for (let b = 0; b < nb; b++) {
      obs[b] = Math.log(pv[b] * 0.5 + 1e-9);
      obs[nb + b] = Math.log(unv * 0.5 * (silent[t] ? 1 : 1) + 1e-12);
    }
    const cur = new Float64Array(S).fill(-Infinity);
    const bp = new Int32Array(S);
    for (let half = 0; half < 2; half++) {
      const base = half * nb;
      const other = (1 - half) * nb;
      for (let j = 0; j < nb; j++) {
        let best = -Infinity;
        let arg = base + j;
        const from = Math.max(0, j - JUMP);
        const to = Math.min(nb - 1, j + JUMP);
        for (let i = from; i <= to; i++) {
          const v = prev[base + i] + logT[i - j + JUMP] + STAY;
          if (v > best) [best, arg] = [v, base + i];
        }
        const sw = prev[other + j] + SWITCH;
        if (sw > best) [best, arg] = [sw, other + j];
        cur[base + j] = best + obs[base + j];
        bp[base + j] = arg;
      }
    }
    // keep numbers in range
    let mx = -Infinity;
    for (let k = 0; k < S; k++) if (cur[k] > mx) mx = cur[k];
    for (let k = 0; k < S; k++) cur[k] -= mx;
    back.push(bp);
    prev = cur;
  }
  let state = 0;
  for (let k = 1; k < S; k++) if (prev[k] > prev[state]) state = k;
  const path = new Int32Array(T);
  for (let t = T - 1; t >= 0; t--) {
    path[t] = state;
    state = back[t][state];
  }
  // A voiced frame's pitch: its best candidate near the chosen bin (finer than the bin), else the bin's centre.
  return Array.from(path, (st, t) => {
    if (st >= nb || silent[t]) return null;
    const centre = lo + (st * BIN_CENTS) / 100;
    let bestM: number | null = null;
    let bestP = 0;
    for (const [m, p] of cands[t]) if (Math.abs(m - centre) <= 0.3 && p > bestP) [bestM, bestP] = [m, p];
    return bestM ?? centre;
  });
}

export type PitchMethod = 'pyin' | 'yin' | 'crepe';

/** Frame grid and loudness gate shared by every method (frame f starts at f × hop samples). */
export function pitchFrames(buffer: AudioBuffer) {
  const data = toMono(buffer);
  const sr = buffer.sampleRate;
  const frameSize = Math.pow(2, Math.ceil(Math.log2((sr / MIN_HZ) * 2.2)));
  const hop = Math.round(sr * HOP_SECONDS);
  // Pass 1: loudness per frame, to find a voice-level threshold.
  const count = Math.max(0, Math.floor((data.length - frameSize) / hop));
  const rms = new Float32Array(count);
  // Short window (20 ms) at the frame's start so quick dips between repeated notes show up.
  const win = Math.round(sr * 0.02);
  for (let f = 0; f < count; f++) {
    let sum = 0;
    for (let i = 0; i < win; i++) sum += data[f * hop + i] ** 2;
    rms[f] = Math.sqrt(sum / win);
  }
  const loud = [...rms].sort((x, y) => x - y);
  const peak = loud[Math.floor(loud.length * 0.95)] ?? 0;
  const floor = loud[Math.floor(loud.length * 0.05)] ?? 0; // background noise level
  const gate = Math.max(0.004, Math.min(floor * 3, peak * 0.25), peak * 0.08);
  const silent = Array.from(rms, (r) => r < gate * 0.6);
  return { data, sr, frameSize, hop, count, rms, gate, silent };
}

/**
 * Pitch line → notes. `external` = candidates per frame from another hearer (CREPE), on the same frame grid.
 */
export function trackPitch(buffer: AudioBuffer, method: PitchMethod = 'pyin', external?: [number, number][][]): TrackedNote[] {
  const { data, sr, frameSize, hop, count, rms, gate, silent } = pitchFrames(buffer);
  const frame = new Float32Array(frameSize);
  const diff = new Float32Array(Math.floor(frameSize / 2) + 1);

  // Pass 2: pitch per frame (fractional MIDI or null).
  let pitch: (number | null)[];
  if (method === 'crepe' && external) {
    pitch = viterbiLine(external.slice(0, count), silent);
    pitch = pitch.map((v, f) => (v !== null && rms[f] < gate ? null : v));
  } else if (method === 'pyin') {
    const cands: [number, number][][] = [];
    for (let f = 0; f < count; f++) {
      if (silent[f]) {
        cands.push([]);
        continue;
      }
      frame.set(data.subarray(f * hop, f * hop + frameSize));
      const maxTau = cmndf(frame, sr, diff);
      cands.push(pyinCandidates(diff, maxTau, sr));
    }
    pitch = viterbiLine(cands, silent);
    // quiet edges of the voice still count as silence for cutting notes
    pitch = pitch.map((v, f) => (v !== null && rms[f] < gate ? null : v));
  } else {
    const raw: (number | null)[] = new Array(count).fill(null);
    for (let f = 0; f < count; f++) {
      if (rms[f] < gate) continue;
      frame.set(data.subarray(f * hop, f * hop + frameSize));
      const hz = yin(frame, sr, diff);
      if (hz > 0) raw[f] = 69 + 12 * Math.log2(hz / 440);
    }
    pitch = raw.map((v, i) => {
      if (v === null) return null;
      const win: number[] = [];
      for (let j = i - 2; j <= i + 2; j++) {
        const x = raw[j];
        if (x !== null && x !== undefined) win.push(x);
      }
      let m = median(win);
      // Fix octave jumps, a common tracking error.
      if (Math.abs(v - m) > 9) return null;
      m = Math.abs(v - m) < 1 ? m : v;
      return m;
    });

  }

  // Pass 3: cut the pitch line into notes on silences and on stable pitch changes.
  const segs: { start: number; end: number; values: number[]; level: number }[] = [];
  let cur: { start: number; end: number; values: number[]; level: number } | null = null;
  let gap = 0;
  let pending: number[] = [];
  let dipAt = -1;
  const close = () => {
    if (cur) segs.push(cur);
    cur = null;
    dipAt = -1;
  };
  for (let f = 0; f < count; f++) {
    const v = pitch[f];
    if (v === null) {
      gap++;
      if (gap >= GAP_FRAMES) {
        close();
        pending = [];
      }
      continue;
    }
    gap = 0;
    if (!cur) {
      cur = { start: f, end: f + 1, values: [v], level: rms[f] };
      dipAt = -1;
      continue;
    }
    const center = median(cur.values.slice(-15));
    if (Math.abs(v - center) > CHANGE_SEMITONES) {
      pending.push(v);
      if (pending.length >= CHANGE_FRAMES) {
        const startAt = f - pending.length + 1;
        cur.end = startAt;
        close();
        cur = { start: startAt, end: f + 1, values: pending, level: rms[f] };
        pending = [];
      }
      continue;
    }
    // A loudness dip and rise on the same pitch is a new note ("da-da").
    if (rms[f] < cur.level * DIP_RATIO) {
      if (dipAt < 0 || rms[f] < rms[dipAt]) dipAt = f;
    } else if (dipAt >= 0 && rms[f] > cur.level * RISE_RATIO && dipAt - cur.start >= MIN_NOTE_FRAMES) {
      const at = dipAt;
      cur.end = at;
      close();
      cur = { start: at, end: f + 1, values: [v], level: rms[f] };
      pending = [];
      continue;
    }
    for (const pv of pending) cur.values.push(pv);
    pending = [];
    cur.values.push(v);
    cur.end = f + 1;
    cur.level = Math.max(cur.level, rms[f]);
  }
  close();

  const notes = segs
    // The pitch of a note = the middle of its steady part: the slide into the note and out of it are left out.
    .map((s) => {
      const cut = Math.floor(s.values.length * 0.2);
      const core = s.values.length >= 6 ? s.values.slice(cut, s.values.length - cut) : s.values;
      return { start: s.start * HOP_SECONDS, dur: (s.end - s.start) * HOP_SECONDS, pitch: median(core), level: s.level };
    })
    .filter((n) => n.dur >= MIN_NOTE_SECONDS);
  if (!notes.length) return [];

  // People rarely hum exactly in tune: find the common offset from the semitone grid and remove it.
  let sx = 0;
  let sy = 0;
  for (const n of notes) {
    const a = 2 * Math.PI * (n.pitch - Math.round(n.pitch));
    sx += Math.cos(a) * n.dur;
    sy += Math.sin(a) * n.dur;
  }
  const offset = Math.atan2(sy, sx) / (2 * Math.PI);
  const maxLevel = Math.max(...notes.map((n) => n.level)) || 1;
  return notes.map((n) => ({
    startTimeSeconds: n.start,
    durationSeconds: n.dur,
    pitchMidi: Math.round(n.pitch - offset),
    pitchFloat: n.pitch - offset,
    amplitude: Math.min(1, n.level / maxLevel),
  }));
}
