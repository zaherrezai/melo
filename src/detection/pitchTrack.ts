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

export function trackPitch(buffer: AudioBuffer): TrackedNote[] {
  const data = toMono(buffer);
  const sr = buffer.sampleRate;
  const frameSize = Math.pow(2, Math.ceil(Math.log2((sr / MIN_HZ) * 2.2)));
  const hop = Math.round(sr * HOP_SECONDS);
  const frame = new Float32Array(frameSize);
  const diff = new Float32Array(Math.floor(frameSize / 2) + 1);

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

  // Pass 2: pitch per voiced frame (as a fractional MIDI number), smoothed by a median filter.
  const raw: (number | null)[] = new Array(count).fill(null);
  for (let f = 0; f < count; f++) {
    if (rms[f] < gate) continue;
    frame.set(data.subarray(f * hop, f * hop + frameSize));
    const hz = yin(frame, sr, diff);
    if (hz > 0) raw[f] = 69 + 12 * Math.log2(hz / 440);
  }
  const pitch = raw.map((v, i) => {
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
