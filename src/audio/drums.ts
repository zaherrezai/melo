import * as Tone from 'tone';
import type { Effects } from '../models';
import { EffectChain } from './effects';
import { factor, isCentered, paletteChain } from './palette';
import { DriveStage } from './plugins/builtin';

/**
 * Drum kits: real recordings (Virtuosity Drums, CC0, public/samples/drums, made by scripts/build-drums.py)
 * mixed with synthesized sounds (808 kicks, claps, electronic hats).
 * Each lane is one drum; notes use General MIDI drum numbers, so MIDI export and
 * sample-based kits from sound packs (category "drums", recordings keyed by these notes) work the same way.
 *
 * Every lane has several sounds ("variants", e.g. kick: acoustic / 808 boom / punchy / lo-fi / deep).
 * A kit (presets.json, kind "drums") picks a variant and a pitch / length / level per lane, so kits
 * really sound different. The user can change each drum of a clip (Pattern.soundParams):
 *   drum.<lane>.sound  index into DRUM_VARIANTS[lane]
 *   drum.<lane>.vol    dB, -24..+6
 *   drum.<lane>.tune   semitones, -24..+24
 *   drum.<lane>.decay  length factor, 0.3..3
 */

export type DrumGroup = 'kick' | 'snare' | 'hat' | 'cymbal' | 'tom' | 'perc';
export const DRUM_GROUPS: DrumGroup[] = ['kick', 'snare', 'hat', 'cymbal', 'tom', 'perc'];

export interface DrumLane {
  id: string;
  pitch: number; // General MIDI drum note
  group: DrumGroup; // for the "Add drum" picker
  key?: string; // computer key (physical position)
  main?: boolean; // shown in a new beat before the user adds or removes drums
}

/** Top to bottom as shown in the beat grid. */
export const DRUM_LANES: DrumLane[] = [
  { id: 'crash', pitch: 49, group: 'cymbal', key: 'KeyL', main: true },
  { id: 'crash2', pitch: 57, group: 'cymbal' },
  { id: 'ride', pitch: 51, group: 'cymbal' },
  { id: 'ride2', pitch: 59, group: 'cymbal' },
  { id: 'openHat', pitch: 46, group: 'hat', key: 'KeyF', main: true },
  { id: 'closedHat', pitch: 42, group: 'hat', key: 'KeyD', main: true },
  { id: 'pedalHat', pitch: 44, group: 'hat' },
  { id: 'shaker', pitch: 70, group: 'perc' },
  { id: 'tambourine', pitch: 54, group: 'perc' },
  { id: 'cabasa', pitch: 69, group: 'perc' },
  { id: 'sleighbells', pitch: 83, group: 'perc' },
  { id: 'belltree', pitch: 84, group: 'perc' },
  { id: 'cowbell', pitch: 56, group: 'perc' },
  { id: 'agogoHigh', pitch: 67, group: 'perc' },
  { id: 'agogoLow', pitch: 68, group: 'perc' },
  { id: 'triangle', pitch: 81, group: 'perc' },
  { id: 'clave', pitch: 75, group: 'perc' },
  { id: 'guiro', pitch: 73, group: 'perc' },
  { id: 'vibraslap', pitch: 58, group: 'perc' },
  { id: 'whistle', pitch: 71, group: 'perc' },
  { id: 'bongo', pitch: 60, group: 'perc' },
  { id: 'lowBongo', pitch: 61, group: 'perc' },
  { id: 'highConga', pitch: 62, group: 'perc' },
  { id: 'lowConga', pitch: 64, group: 'perc' },
  { id: 'tumba', pitch: 66, group: 'perc' },
  { id: 'clap', pitch: 39, group: 'snare', key: 'KeyG', main: true },
  { id: 'snare', pitch: 38, group: 'snare', key: 'KeyS', main: true },
  { id: 'snare2', pitch: 40, group: 'snare' },
  { id: 'rim', pitch: 37, group: 'snare', key: 'KeyH', main: true },
  { id: 'highTom', pitch: 50, group: 'tom', key: 'KeyK', main: true },
  { id: 'midTom', pitch: 47, group: 'tom' },
  { id: 'lowTom', pitch: 45, group: 'tom', key: 'KeyJ', main: true },
  { id: 'kick', pitch: 36, group: 'kick', key: 'KeyA', main: true },
  { id: 'kick2', pitch: 35, group: 'kick' },
];

export const DRUM_KEYS: Record<string, number> = Object.fromEntries(DRUM_LANES.filter((l) => l.key).map((l) => [l.key!, l.pitch]));
const laneByPitch = new Map(DRUM_LANES.map((l) => [l.pitch, l]));
export const drumLane = (pitch: number) => laneByPitch.get(pitch);

// ---------- sounds ----------

interface HitParams {
  tune: number; // semitones
  decay: number; // length factor
}
interface Voice {
  hit(time: number, velocity: number, p: HitParams): void;
  dispose(): void;
}
type Recipe = (out: Tone.InputNode) => Voice;

const st = (hz: number, semis: number) => hz * Math.pow(2, semis / 12);

/** Keeps every node so the voice can dispose them. */
function make(out: Tone.InputNode, build: (keep: <T extends { dispose(): unknown }>(n: T) => T, out: Tone.InputNode) => Voice['hit']): Voice {
  const nodes: { dispose(): unknown }[] = [];
  const keep = <T extends { dispose(): unknown }>(n: T) => (nodes.push(n), n);
  const hit = build(keep, out);
  return { hit, dispose: () => nodes.forEach((n) => n.dispose()) };
}

const env = (decay: number, attack = 0.001) => ({ attack, decay, sustain: 0, release: 0.02 });

/** A pitched drum body (kick, tom, conga): a sine whose pitch falls quickly. */
const membrane = (hz: number, o: { pitchDecay: number; octaves: number; decay: number; db: number; drive?: number; lowpass?: number; click?: number }): Recipe => (out) =>
  make(out, (keep) => {
    let dest: Tone.InputNode = out;
    if (o.lowpass) dest = keep(new Tone.Filter(o.lowpass, 'lowpass')).connect(out);
    if (o.drive) {
      // a real drive (tanh), not the old radio-like distortion
      const d = keep(new DriveStage(o.drive > 0.6));
      d.setDrive(o.drive);
      d.setTone(o.lowpass ?? 9000);
      d.setLevelDb(-2);
      d.output.connect(dest);
      dest = d.input;
    }
    const body = keep(new Tone.MembraneSynth({ pitchDecay: o.pitchDecay, octaves: o.octaves, envelope: env(o.decay) })).connect(dest);
    body.volume.value = o.db;
    let click: Tone.NoiseSynth | null = null;
    if (o.click !== undefined) {
      const hp = keep(new Tone.Filter(3000, 'highpass')).connect(out);
      click = keep(new Tone.NoiseSynth({ envelope: env(0.008) })).connect(hp);
      click.volume.value = o.click;
    }
    return (t, v, p) => {
      body.envelope.decay = o.decay * p.decay;
      body.triggerAttackRelease(st(hz, p.tune), 0.05, t, v);
      click?.triggerAttackRelease(0.01, t, v);
    };
  });

/** Noise through a filter (snare wires, hats, shakers, cymbal wash). */
const noise = (o: { type?: 'white' | 'pink' | 'brown'; filter: BiquadFilterType; hz: number; q?: number; decay: number; attack?: number; db: number; body?: { hz: number; decay: number; db: number }; bursts?: number }): Recipe => (out) =>
  make(out, (keep) => {
    const filter = keep(new Tone.Filter({ type: o.filter, frequency: o.hz, Q: o.q ?? 1 })).connect(out);
    const n = keep(new Tone.NoiseSynth({ noise: { type: o.type ?? 'white' }, envelope: env(o.decay, o.attack) })).connect(filter);
    n.volume.value = o.db;
    const burst = o.bursts ? keep(new Tone.NoiseSynth({ envelope: env(0.011) })).connect(filter) : null;
    if (burst) burst.volume.value = o.db;
    let body: Tone.MembraneSynth | null = null;
    if (o.body) {
      body = keep(new Tone.MembraneSynth({ pitchDecay: 0.01, octaves: 1.5, envelope: env(o.body.decay) })).connect(out);
      body.volume.value = o.body.db;
    }
    return (t, v, p) => {
      filter.frequency.setValueAtTime(st(o.hz, p.tune), t);
      n.envelope.decay = o.decay * p.decay;
      const delay = burst ? o.bursts! * 0.011 : 0;
      if (burst) for (let i = 0; i < o.bursts!; i++) burst.triggerAttackRelease(0.008, t + i * 0.011, v);
      n.triggerAttackRelease(0.02, t + delay, v);
      if (body && o.body) body.triggerAttackRelease(st(o.body.hz, p.tune), 0.03, t, v);
    };
  });

/** Metallic ring (hats, cymbals, tambourine), optionally with a noise wash on top. */
const metal = (o: { hz: number; harmonicity: number; modulationIndex: number; resonance: number; decay: number; db: number; wash?: { hz: number; decay: number; db: number } }): Recipe => (out) =>
  make(out, (keep) => {
    const m = keep(new Tone.MetalSynth({ envelope: { attack: 0.001, decay: o.decay, release: 0.02 }, harmonicity: o.harmonicity, modulationIndex: o.modulationIndex, resonance: o.resonance, octaves: 1.5 })).connect(out);
    m.volume.value = o.db;
    let wash: Tone.NoiseSynth | null = null;
    if (o.wash) {
      const hp = keep(new Tone.Filter(o.wash.hz, 'highpass')).connect(out);
      wash = keep(new Tone.NoiseSynth({ envelope: env(o.wash.decay) })).connect(hp);
      wash.volume.value = o.wash.db;
    }
    return (t, v, p) => {
      m.envelope.decay = o.decay * p.decay;
      m.triggerAttackRelease(st(o.hz, p.tune), 0.02, t, v);
      if (wash && o.wash) {
        wash.envelope.decay = o.wash.decay * p.decay;
        wash.triggerAttackRelease(0.02, t, v);
      }
    };
  });

/** Short tuned tones (cowbell, clave, woodblock). */
const tone = (o: { freqs: number[]; type: 'sine' | 'square' | 'triangle'; decay: number; db: number; bandpass?: number }): Recipe => (out) =>
  make(out, (keep) => {
    const dest = o.bandpass ? keep(new Tone.Filter({ type: 'bandpass', frequency: o.bandpass, Q: 2 })).connect(out) : out;
    const oscs = o.freqs.map(() => {
      const s = keep(new Tone.Synth({ oscillator: { type: o.type }, envelope: env(o.decay) })).connect(dest);
      s.volume.value = o.db;
      return s;
    });
    return (t, v, p) =>
      oscs.forEach((s, i) => {
        s.envelope.decay = o.decay * p.decay;
        s.triggerAttackRelease(st(o.freqs[i], p.tune), 0.02, t, v);
      });
  });

// ---------- recorded sounds ----------

const SAMPLE_FILES = [
  'kick', 'snare', 'rim', 'rimshot', 'closedHat', 'halfHat', 'pedalHat', 'openHat', 'crash', 'ride', 'rideBell', 'highTom', 'lowTom',
  'cowbell', 'clave', 'highConga', 'lowConga', 'shaker', 'tambourine', 'triangle', 'bongo',
  'kickDry', 'snareFlam', 'snareRoll', 'snareMuted', 'snareSoft', 'snareOff', 'stickShot', 'crashSizzle', 'flatRide', 'hatQuarter', 'tomMuted', 'tomRim',
  'lofiKick', 'lofiSnare', 'lofiRim', 'lofiHat', 'lofiOpenHat', 'lofiRide', 'lofiCrash', 'lofiTom',
  'lowBongo', 'tumba', 'agogoHigh', 'agogoLow', 'cabasa', 'guiro', 'sleighbells', 'vibraslap', 'whistle', 'belltree',
];
const drumBuffers = new Map<string, AudioBuffer>();
let drumLoad: Promise<boolean> | null = null;

/** Loads the recorded drums once (about 0.5 MB). Resolves false if they could not be loaded (synth sounds still play). */
export function loadDrumSamples(): Promise<boolean> {
  if (!drumLoad) {
    drumLoad = (async () => {
      try {
        const raw = Tone.getContext().rawContext as BaseAudioContext;
        await Promise.all(
          SAMPLE_FILES.map(async (f) => {
            const r = await fetch(`${import.meta.env.BASE_URL}samples/drums/${f}.mp3`);
            if (!r.ok) throw new Error(`${r.status} ${f}`);
            drumBuffers.set(f, await raw.decodeAudioData(await r.arrayBuffer()));
          }),
        );
        return true;
      } catch (e) {
        console.warn('Recorded drums failed to load.', e);
        drumLoad = null;
        return false;
      }
    })();
  }
  return drumLoad;
}
export const drumSamplesReady = () => drumBuffers.size === SAMPLE_FILES.length;

/**
 * A recorded drum. Each hit is a one-shot buffer source made in the same audio context as the
 * lane's output (works in offline rendering too). Pitch = playback speed; "length" shorter than 1 fades it early.
 */
const sample = (file: string, o: { db?: number; tune?: number } = {}): Recipe => (out) => {
  const node = out as Tone.ToneAudioNode;
  return {
    hit: (t, v, p) => {
      const buf = drumBuffers.get(file);
      if (!buf) return;
      const ctx = node.context.rawContext as BaseAudioContext;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const rate = Math.pow(2, (p.tune + (o.tune ?? 0)) / 12);
      src.playbackRate.value = rate;
      const g = ctx.createGain();
      const level = Tone.dbToGain(o.db ?? 0) * Math.max(0.05, v);
      g.gain.setValueAtTime(level, t);
      if (p.decay < 1) {
        const len = (buf.duration / rate) * p.decay;
        g.gain.setValueAtTime(level, t + len * 0.4);
        g.gain.exponentialRampToValueAtTime(0.0001, t + len);
        src.stop(t + len + 0.02);
      }
      src.connect(g);
      Tone.connect(g, node);
      src.onended = () => g.disconnect();
      src.start(t);
    },
    dispose: () => {},
  };
};

/** Lane -> its sounds; the first one is used when a kit does not say. */
export const DRUM_VARIANTS: Record<string, Record<string, Recipe>> = {
  kick: {
    real: sample('kick'),
    realDry: sample('kickDry'),
    realLofi: sample('lofiKick'),
    acoustic: membrane(55, { pitchDecay: 0.03, octaves: 4, decay: 0.35, db: -4, click: -20 }),
    boom808: membrane(42, { pitchDecay: 0.09, octaves: 5, decay: 1.2, db: -4 }),
    punchy: membrane(50, { pitchDecay: 0.02, octaves: 6, decay: 0.45, db: -8, drive: 0.35, click: -16 }),
    lofi: membrane(55, { pitchDecay: 0.04, octaves: 4, decay: 0.3, db: -3, lowpass: 900 }),
    deep: membrane(36, { pitchDecay: 0.16, octaves: 3, decay: 1.7, db: -3 }),
    // heavy modern kicks (round 14): hard EDM, long 808, distorted 808
    hardEdm: membrane(52, { pitchDecay: 0.03, octaves: 7, decay: 0.5, db: -6, drive: 0.8, click: -12 }),
    heavy808: membrane(38, { pitchDecay: 0.12, octaves: 5, decay: 2.2, db: -3, drive: 0.45 }),
    dirty808: membrane(40, { pitchDecay: 0.08, octaves: 6, decay: 1.6, db: -5, drive: 0.9, lowpass: 5000 }),
  },
  snare: {
    real: sample('snare'),
    realSoft: sample('snareSoft'),
    realMuted: sample('snareMuted'),
    realFlam: sample('snareFlam'),
    realOff: sample('snareOff'),
    realStick: sample('stickShot'),
    realLofi: sample('lofiSnare'),
    acoustic: noise({ filter: 'highpass', hz: 1200, decay: 0.2, db: -13, body: { hz: 190, decay: 0.12, db: -12 } }),
    tight: noise({ filter: 'highpass', hz: 2000, decay: 0.12, db: -10, body: { hz: 230, decay: 0.08, db: -10 } }),
    lofi: noise({ type: 'pink', filter: 'lowpass', hz: 3500, decay: 0.16, db: -10, body: { hz: 180, decay: 0.1, db: -12 } }),
    brush: noise({ type: 'pink', filter: 'highpass', hz: 2500, decay: 0.35, attack: 0.02, db: -14 }),
    trap: noise({ filter: 'highpass', hz: 1800, decay: 0.1, db: -9, body: { hz: 260, decay: 0.05, db: -9 } }),
  },
  clap: {
    clap: noise({ filter: 'bandpass', hz: 1100, q: 1.2, decay: 0.18, db: -2, bursts: 3 }),
    snap: noise({ filter: 'highpass', hz: 2500, decay: 0.05, db: -4 }),
    big: noise({ filter: 'bandpass', hz: 1000, q: 0.8, decay: 0.4, db: -4, bursts: 5 }),
  },
  closedHat: {
    real: sample('closedHat'),
    realHalf: sample('halfHat'),
    realPedal: sample('pedalHat'),
    realQuarter: sample('hatQuarter'),
    realLofi: sample('lofiHat'),
    metal: metal({ hz: 320, harmonicity: 5.1, modulationIndex: 32, resonance: 4500, decay: 0.05, db: -24 }),
    electronic: noise({ filter: 'highpass', hz: 7000, decay: 0.04, db: -14 }),
    lofi: noise({ type: 'pink', filter: 'bandpass', hz: 6000, q: 0.7, decay: 0.05, db: -10 }),
  },
  openHat: {
    real: sample('openHat'),
    realQuarter: sample('hatQuarter'),
    realLofi: sample('lofiOpenHat'),
    metal: metal({ hz: 320, harmonicity: 5.1, modulationIndex: 32, resonance: 4500, decay: 0.35, db: -24 }),
    electronic: noise({ filter: 'highpass', hz: 7000, decay: 0.3, db: -15 }),
    lofi: noise({ type: 'pink', filter: 'bandpass', hz: 6000, q: 0.7, decay: 0.3, db: -11 }),
  },
  crash: {
    real: sample('crash'),
    realSizzle: sample('crashSizzle'),
    realLofi: sample('lofiCrash'),
    crash: metal({ hz: 300, harmonicity: 3.1, modulationIndex: 20, resonance: 5000, decay: 1.4, db: -26, wash: { hz: 4000, decay: 1.5, db: -20 } }),
    splash: metal({ hz: 420, harmonicity: 3.7, modulationIndex: 24, resonance: 6000, decay: 0.6, db: -26, wash: { hz: 5000, decay: 0.6, db: -20 } }),
    electronic: noise({ filter: 'highpass', hz: 3500, decay: 1.6, db: -16 }),
  },
  ride: {
    real: sample('ride'),
    realBell: sample('rideBell'),
    realFlat: sample('flatRide'),
    realLofi: sample('lofiRide'),
    ride: metal({ hz: 500, harmonicity: 5.8, modulationIndex: 16, resonance: 7000, decay: 1.2, db: -26 }),
    bell: metal({ hz: 700, harmonicity: 2.1, modulationIndex: 8, resonance: 8000, decay: 0.9, db: -24 }),
  },
  shaker: {
    real: sample('shaker'),
    shaker: noise({ filter: 'highpass', hz: 5000, decay: 0.08, attack: 0.02, db: -16 }),
    soft: noise({ type: 'pink', filter: 'bandpass', hz: 4000, decay: 0.12, attack: 0.03, db: -14 }),
  },
  tambourine: {
    real: sample('tambourine'),
    tambourine: metal({ hz: 900, harmonicity: 8, modulationIndex: 20, resonance: 8000, decay: 0.25, db: -26, wash: { hz: 7000, decay: 0.15, db: -20 } }),
  },
  cowbell: {
    real: sample('cowbell'),
    electronic: tone({ freqs: [540, 800], type: 'square', decay: 0.3, db: -22, bandpass: 800 }),
    acoustic: tone({ freqs: [560, 845], type: 'triangle', decay: 0.18, db: -14 }),
  },
  clave: {
    real: sample('clave'),
    clave: tone({ freqs: [2500], type: 'sine', decay: 0.05, db: -12 }),
    woodblock: tone({ freqs: [1200], type: 'triangle', decay: 0.06, db: -10 }),
  },
  highConga: { real: sample('highConga'), conga: membrane(330, { pitchDecay: 0.01, octaves: 1.2, decay: 0.25, db: -8 }) },
  lowConga: { real: sample('lowConga'), conga: membrane(220, { pitchDecay: 0.01, octaves: 1.2, decay: 0.3, db: -8 }) },
  rim: {
    real: sample('rim'),
    realShot: sample('rimshot'),
    realLofi: sample('lofiRim'),
    rim: membrane(520, { pitchDecay: 0.005, octaves: 0.5, decay: 0.04, db: -10 }),
    click: noise({ filter: 'bandpass', hz: 1800, q: 3, decay: 0.02, db: -4 }),
  },
  triangle: { real: sample('triangle') },
  bongo: { real: sample('bongo') },
  lowBongo: { real: sample('lowBongo') },
  tumba: { real: sample('tumba') },
  agogoHigh: { real: sample('agogoHigh') },
  agogoLow: { real: sample('agogoLow') },
  cabasa: { real: sample('cabasa') },
  guiro: { real: sample('guiro') },
  sleighbells: { real: sample('sleighbells') },
  vibraslap: { real: sample('vibraslap') },
  whistle: { real: sample('whistle') },
  belltree: { real: sample('belltree') },
  pedalHat: { real: sample('pedalHat'), realQuarter: sample('hatQuarter') },
  crash2: { realSizzle: sample('crashSizzle'), real: sample('crash', { tune: 2 }), realLofi: sample('lofiCrash') },
  ride2: { realFlat: sample('flatRide'), realBell: sample('rideBell'), real: sample('ride') },
  highTom: {
    real: sample('highTom'),
    acoustic: membrane(165, { pitchDecay: 0.03, octaves: 2, decay: 0.35, db: -8 }),
    electronic: membrane(180, { pitchDecay: 0.2, octaves: 2.5, decay: 0.6, db: -8 }),
  },
  midTom: {
    real: sample('lowTom', { tune: 4 }),
    acoustic: membrane(130, { pitchDecay: 0.03, octaves: 2, decay: 0.38, db: -8 }),
    electronic: membrane(140, { pitchDecay: 0.2, octaves: 2.5, decay: 0.65, db: -8 }),
  },
  lowTom: {
    real: sample('lowTom'),
    realMuted: sample('tomMuted'),
    realRim: sample('tomRim'),
    realLofi: sample('lofiTom'),
    acoustic: membrane(100, { pitchDecay: 0.03, octaves: 2, decay: 0.4, db: -8 }),
    electronic: membrane(105, { pitchDecay: 0.2, octaves: 2.5, decay: 0.7, db: -8 }),
  },
};

// Second kick / snare: the same sounds in another order, so a beat can have two different ones.
{
  const { realDry, ...kicks } = DRUM_VARIANTS.kick;
  DRUM_VARIANTS.kick2 = { boom808: kicks.boom808, realDry, ...kicks };
  const { realOff, ...snares } = DRUM_VARIANTS.snare;
  DRUM_VARIANTS.snare2 = { realOff, realRoll: sample('snareRoll'), ...snares };
}

export const variantIds = (lane: string) => Object.keys(DRUM_VARIANTS[lane] ?? {});

/**
 * The drums shown in a beat, top to bottom: the clip's own list if the user added or removed drums,
 * else the kit's list (or the main drums); drums that have hits are always shown.
 */
export function shownLanes(chosen: string[] | undefined, kit: DrumKitOptions | undefined, usedPitches: Set<number>): DrumLane[] {
  const ids = new Set(chosen ?? kit?.lanes ?? DRUM_LANES.filter((l) => l.main).map((l) => l.id));
  return DRUM_LANES.filter((l) => ids.has(l.id) || usedPitches.has(l.pitch));
}

/** Kit settings (presets.json → instruments[].options for kind "drums"). */
export interface DrumKitOptions {
  sounds?: Record<string, string>; // lane -> variant
  tune?: Record<string, number>; // lane -> semitones
  decay?: Record<string, number>; // lane -> length factor
  level?: Record<string, number>; // lane -> dB
  lanes?: string[]; // drums shown in a new beat with this kit (default: the main ones)
}

/** One drum's current settings: the user's change, else the kit's, else neutral. */
export function drumSetting(kit: DrumKitOptions | undefined, user: Record<string, number> | undefined, lane: string) {
  const ids = variantIds(lane);
  const userSound = user?.[`drum.${lane}.sound`];
  const variant = userSound !== undefined ? ids[Math.round(userSound)] : kit?.sounds?.[lane];
  return {
    variant: variant && ids.includes(variant) ? variant : ids[0],
    vol: (kit?.level?.[lane] ?? 0) + (user?.[`drum.${lane}.vol`] ?? 0),
    tune: (kit?.tune?.[lane] ?? 0) + (user?.[`drum.${lane}.tune`] ?? 0),
    decay: (kit?.decay?.[lane] ?? 1) * (user?.[`drum.${lane}.decay`] ?? 1),
  };
}

/** A drum's own "how it sounds" (palette and effects), set in the Studio for one drum row. */
export type DrumFx = Record<string, Effects>;

/** Nothing changed: the drum plays as it is (no extra audio nodes are made). */
export function isNeutralDrumFx(e: Effects | undefined): boolean {
  return !e || (isCentered(e.palette) && !e.space && !e.echo && !e.grit && (e.tone ?? 1) >= 0.999 && !e.advanced);
}
export const neutralDrumEffects = (): Effects => ({ space: 0, echo: 0, grit: 0, tone: 1 });

/** lane gain -> [smooth -> buzz -> shelf -> wobble] -> effects -> kit output; made only for a drum that has its own sound. */
class LaneFx {
  readonly input = new Tone.Gain(1);
  private smooth = new Tone.Filter({ type: 'lowpass', frequency: 18000, Q: 0, rolloff: -12 });
  private buzz = new DriveStage(true);
  private shelf = new Tone.Filter({ type: 'highshelf', frequency: 2500, gain: 0 });
  private vibrato = new Tone.Vibrato({ frequency: 5, depth: 0, wet: 0 });
  private chain: EffectChain;

  constructor(e: Effects, out: Tone.InputNode) {
    this.chain = new EffectChain(e, out);
    this.input.connect(this.smooth);
    this.smooth.connect(this.buzz.input);
    this.buzz.output.chain(this.shelf, this.vibrato, this.chain.input);
    this.set(e);
  }

  set(e: Effects): void {
    const c = paletteChain(e.palette);
    this.smooth.frequency.rampTo(c.smoothHz, 0.05);
    // Buzzy: real drive (from a little grit to a hard, electric fuzz)
    this.buzz.setMix(Math.min(1, c.buzz * 1.5));
    this.buzz.setDrive(0.2 + 0.8 * c.buzz);
    this.buzz.setTone(4000 + 8000 * (1 - c.buzz));
    this.shelf.gain.rampTo(c.shelfDb - (e.palette ? Math.max(0, (0.5 - e.palette.colour.y) * 2) * 18 : 0), 0.05); // dark = less top
    this.vibrato.frequency.rampTo(c.vibratoHz, 0.05);
    this.vibrato.depth.rampTo(c.vibratoDepth, 0.05);
    this.vibrato.wet.value = c.vibratoDepth > 0 ? 1 : 0;
    this.chain.apply(e);
  }

  ready(): Promise<void> {
    return this.chain.ready();
  }

  dispose(): void {
    [this.input, this.smooth, this.buzz, this.shelf, this.vibrato, this.chain].forEach((n) => n.dispose());
  }
}

export interface DrumKit {
  hit(pitch: number, time: number, velocity: number): void;
  setMix(user: Record<string, number> | undefined): void;
  /** Each drum's own palette and effects. */
  setFx(fx: DrumFx | undefined): void;
  dispose(): void;
}

export function createDrumKit(options: DrumKitOptions | undefined, out: Tone.InputNode): DrumKit {
  let user: Record<string, number> | undefined;
  /**
   * A drum's voice is made on its first hit (34 drums × every clip would be far too many audio nodes),
   * always in the audio context the kit was made in (offline rendering plays hits while another one may be current),
   * and made again when its sound is swapped.
   */
  const ctx = Tone.getContext();
  const lanes = new Map<string, { variant: string; voice: Voice; gain: Tone.Gain; fx?: LaneFx }>();
  let drumFx: DrumFx | undefined;
  /** Routes a drum through its own sound when it has one (made in the kit's context, see build). */
  const routeFx = (lane: string) => {
    const l = lanes.get(lane);
    if (!l) return;
    const e = drumFx?.[lane];
    if (isNeutralDrumFx(e)) {
      if (l.fx) {
        l.gain.disconnect();
        l.gain.connect(out as Tone.ToneAudioNode);
        const old = l.fx;
        l.fx = undefined;
        setTimeout(() => old.dispose(), 3000);
      }
      return;
    }
    if (l.fx) return l.fx.set(e!);
    l.fx = new LaneFx(e!, out);
    l.gain.disconnect();
    l.gain.connect(l.fx.input);
  };

  const laneVoice = (lane: string) => {
    const s = drumSetting(options, user, lane);
    if (lanes.get(lane)?.variant !== s.variant) build(lane);
    const l = lanes.get(lane)!;
    return { l, s };
  };
  const build = (lane: string) => {
    const current = Tone.getContext();
    if (current === ctx) return buildNow(lane);
    Tone.setContext(ctx);
    try {
      buildNow(lane);
    } finally {
      Tone.setContext(current);
    }
  };
  const buildNow = (lane: string) => {
    const s = drumSetting(options, user, lane);
    let l = lanes.get(lane);
    if (l && l.variant !== s.variant) {
      const old = l;
      setTimeout(() => {
        old.voice.dispose();
        old.gain.dispose();
      }, 3000);
      l = undefined;
    }
    if (!l) {
      const gain = new Tone.Gain(Tone.dbToGain(s.vol)).connect(out as Tone.ToneAudioNode);
      l = { variant: s.variant, voice: DRUM_VARIANTS[lane][s.variant](gain), gain };
      lanes.set(lane, l);
      routeFx(lane);
    }
  };
  // A drum cannot start before its previous hit (a live key press can come "before" scheduled hits): skip that hit.
  const safe = (fn: () => void) => {
    try {
      fn();
    } catch {
      /* overlapping hit, ignored */
    }
  };

  return {
    hit: (pitch, time, velocity) => {
      const lane = drumLane(pitch);
      if (!lane || !DRUM_VARIANTS[lane.id]) return;
      const { l, s } = laneVoice(lane.id);
      if (lane.id === 'closedHat') {
        // A closed hat stops an open one, like a real hi-hat.
        const open = lanes.get('openHat');
        open?.gain.gain.cancelScheduledValues(time);
        open?.gain.gain.linearRampToValueAtTime(0, time + 0.02);
      }
      if (lane.id === 'openHat') l.gain.gain.setValueAtTime(Tone.dbToGain(s.vol), time);
      // The palette's "short / long" stretches the drum's length.
      const pal = drumFx?.[lane.id]?.palette;
      const decay = pal ? Math.min(8, Math.max(0.03, s.decay * factor(0.5 + (pal.shape.y - 0.5) * 0.75))) : s.decay;
      safe(() => l.voice.hit(time, velocity, { tune: s.tune, decay }));
    },
    setMix: (u) => {
      user = u;
      for (const lane of [...lanes.keys()]) build(lane); // swapped sounds (drums not hit yet are made when first hit)
      for (const [lane, l] of lanes) {
        const s = drumSetting(options, user, lane);
        l.gain.gain.rampTo(Tone.dbToGain(s.vol), 0.05);
      }
    },
    setFx: (fx) => {
      drumFx = fx;
      const current = Tone.getContext();
      if (current !== ctx) Tone.setContext(ctx);
      try {
        for (const lane of lanes.keys()) routeFx(lane);
      } finally {
        if (current !== ctx) Tone.setContext(current);
      }
    },
    dispose: () =>
      lanes.forEach((l) => {
        l.voice.dispose();
        l.gain.dispose();
        l.fx?.dispose();
      }),
  };
}
