import * as Tone from 'tone';
import presets from './presets.json';
import type { PluginParam } from './plugins/types';
import { createDrumKit, drumSamplesReady, loadDrumSamples, type DrumKitOptions, type DrumFx } from './drums';
import { createFx, type FxType } from './fx';
import { DriveStage } from './plugins/builtin';
import { isCentered, paletteChain, paletteParams, type SoundPalette } from './palette';

/**
 * Sounds ("instruments"). Every card in the Sound panel is one SoundDef: built-in ones come
 * from presets.json, more come from installed sound packs (audio/packs.ts). All of them are
 * played through the same Instrument interface and share the same "Advanced" settings.
 */

export type SoundCategory = 'keys' | 'bass' | 'guitar' | 'strings' | 'winds' | 'synth' | 'drums' | 'fx' | 'other';
export const SOUND_CATEGORIES: SoundCategory[] = ['keys', 'bass', 'guitar', 'strings', 'winds', 'synth', 'drums', 'fx', 'other'];

export interface SoundDef {
  id: string;
  icon: string;
  category: SoundCategory;
  kind: 'sampler' | 'synth' | 'fm' | 'mono' | 'pluck' | 'membrane' | 'drums' | 'fx';
  options?: Record<string, unknown>;
  samples?: string; // sample set id (for kind "sampler")
  glide: { oscillator: string };
  volume: number;
  params?: Record<string, number>; // default "Advanced" values for this sound
  name?: { en: string; fa?: string }; // pack sounds carry their own names; built-ins use locales
  packId?: string;
}

// ---------- registry ----------

const sounds = new Map<string, SoundDef>();
export function registerSound(def: SoundDef): void {
  sounds.set(def.id, def);
}
export function unregisterPackSounds(packId: string): void {
  for (const [id, s] of sounds) if (s.packId === packId) sounds.delete(id);
}
export function listSounds(): SoundDef[] {
  return [...sounds.values()];
}
/** Drum kits: notes are drums (General MIDI numbers), edited on the beat grid, never moved higher/lower. */
export function isDrumSound(id: string): boolean {
  return getSound(id).category === 'drums';
}
export function getSound(id: string): SoundDef {
  return sounds.get(id) ?? sounds.get('piano') ?? [...sounds.values()][0];
}
for (const def of presets.instruments as SoundDef[]) registerSound(def);

// ---------- sample sets ----------

interface SampleSet {
  baseUrl?: string;
  files: Record<string, string>; // note name -> file name, URL, or base64 mp3
}
const sampleSets = new Map<string, SampleSet>();
const decoded = new Map<string, Promise<Record<string, AudioBuffer> | null>>();
const ready = new Map<string, Record<string, AudioBuffer>>();

export function registerSampleSet(id: string, set: SampleSet): void {
  sampleSets.set(id, set);
  decoded.delete(id);
  ready.delete(id);
}
for (const [id, set] of Object.entries(presets.sampleSets)) registerSampleSet(id, set);

function base64ToBytes(b64: string): ArrayBuffer {
  const bin = atob(b64.replace(/^data:[^,]*,/, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** Loads and decodes a sample set once. Resolves false if it could not be loaded (a synth is used instead). */
export function loadSampleSet(id: string): Promise<boolean> {
  const set = sampleSets.get(id);
  if (!set) return Promise.resolve(false);
  let p = decoded.get(id);
  if (!p) {
    p = (async () => {
      try {
        const raw = Tone.getContext().rawContext as BaseAudioContext;
        const entries = await Promise.all(
          Object.entries(set.files).map(async ([note, src]) => {
            // base64 can begin with "/", so only a base URL, http(s) or a .mp3 name counts as a file.
            const isUrl = !!set.baseUrl || /^https?:/.test(src) || src.endsWith('.mp3');
            const data = isUrl
              ? await fetch(`${set.baseUrl ? `${import.meta.env.BASE_URL}${set.baseUrl}` : ''}${src}`).then((r) => {
                  if (!r.ok) throw new Error(`${r.status} ${src}`);
                  return r.arrayBuffer();
                })
              : base64ToBytes(src);
            return [note, await raw.decodeAudioData(data)] as const;
          }),
        );
        const map = Object.fromEntries(entries);
        ready.set(id, map);
        return map;
      } catch (e) {
        console.warn(`Samples "${id}" failed to load; using a synth instead.`, e);
        decoded.delete(id);
        return null;
      }
    })();
    decoded.set(id, p);
  }
  return p.then((m) => !!m);
}

/** Makes sure every sample set used by these sounds is loaded. */
export async function loadSounds(soundIds: Iterable<string>): Promise<void> {
  const sets = new Set<string>();
  let drums = false;
  for (const id of soundIds) {
    const s = getSound(id);
    if (s.kind === 'sampler' && s.samples) sets.add(s.samples);
    if (s.kind === 'drums') drums = true;
  }
  await Promise.all([...[...sets].map(loadSampleSet), drums ? loadDrumSamples() : null]);
}

/** True when the sound needs no samples, or its samples are decoded. */
export function soundReady(soundId: string): boolean {
  const s = getSound(soundId);
  if (s.kind === 'drums') return drumSamplesReady();
  return s.kind !== 'sampler' || !s.samples || ready.has(s.samples);
}

// ---------- "Advanced" settings of a sound ----------

export const SOUND_PARAMS: PluginParam[] = [
  { id: 'attack', name: 'Attack', min: 0.001, max: 2, default: 0.01, unit: 's', curve: 'exp' },
  { id: 'decay', name: 'Decay', min: 0.01, max: 4, default: 0.3, unit: 's', curve: 'exp' },
  { id: 'sustain', name: 'Sustain', min: 0, max: 1, default: 0.7, unit: '%' },
  { id: 'release', name: 'Release', min: 0.01, max: 5, default: 0.8, unit: 's', curve: 'exp' },
  { id: 'brightness', name: 'Low-pass cutoff', min: 200, max: 18000, default: 18000, unit: 'Hz', curve: 'exp' },
  { id: 'detune', name: 'Detune', min: -50, max: 50, default: 0, unit: 'cents' },
  { id: 'volume', name: 'Volume', min: -24, max: 6, default: 0, unit: 'dB' },
  // "Deeper": moves every note of the sound (semitones); -12 = one step lower
  { id: 'shift', name: 'Transpose (semitones)', min: -24, max: 12, default: 0, step: 1, unit: 'st' },
  // "Synth" settings (round 13): work on top of any melodic sound
  { id: 'unison', name: 'Unison voices', min: 1, max: 16, default: 1, step: 1 },
  { id: 'unisonDetune', name: 'Unison detune', min: 0, max: 50, default: 12, unit: 'cents' },
  { id: 'spread', name: 'Stereo spread', min: 0, max: 1, default: 0, unit: '%' },
  { id: 'octave', name: 'Octave layer', min: -2, max: 2, default: 0, step: 1, unit: 'oct' },
  { id: 'layerMix', name: 'Layer mix', min: 0, max: 1, default: 0.6, unit: '%' },
  { id: 'glide', name: 'Glide', min: 0, max: 2, default: 0, unit: 's' },
  { id: 'filterEnv', name: 'Filter envelope', min: -1, max: 1, default: 0, unit: '%' },
  { id: 'filterEnvTime', name: 'Filter envelope time', min: 0.03, max: 4, default: 0.4, unit: 's', curve: 'exp' },
  // "Bass" settings (round 14): a deep, heavy, strong low end for any melodic sound
  { id: 'subLevel', name: 'Sub oscillator level', min: 0, max: 1, default: 0, unit: '%' },
  { id: 'subOctave', name: 'Sub octave', min: -2, max: -1, default: -1, step: 1, unit: 'oct' },
  { id: 'punch', name: 'Punch (sub pitch drop)', min: 0, max: 1, default: 0, unit: '%' },
  { id: 'drive', name: 'Drive (saturation)', min: 0, max: 1, default: 0, unit: '%' },
  { id: 'lowBoost', name: 'Low boost (shelf 90 Hz)', min: 0, max: 15, default: 0, unit: 'dB' },
];

/** The "Synth" settings and which kinds of sound have them. */
export const SYNTH_PARAM_IDS = ['shift', 'unison', 'unisonDetune', 'spread', 'octave', 'layerMix', 'glide', 'filterEnv', 'filterEnvTime', 'subLevel', 'subOctave', 'punch', 'drive', 'lowBoost'] as const;
const BASS_IDS = ['subLevel', 'subOctave', 'punch', 'drive', 'lowBoost'];
export function synthParamsFor(sound: SoundDef): PluginParam[] {
  const ids: string[] =
    sound.kind === 'drums' || sound.kind === 'fx' ? []
    : sound.kind === 'pluck' ? ['shift', 'spread', 'filterEnv', 'filterEnvTime', 'drive', 'lowBoost']
    : sound.kind === 'sampler' || sound.kind === 'membrane' ? ['shift', 'unison', 'unisonDetune', 'spread', 'octave', 'layerMix', 'filterEnv', 'filterEnvTime', ...BASS_IDS]
    : [...SYNTH_PARAM_IDS];
  return SOUND_PARAMS.filter((p) => ids.includes(p.id));
}

/** Which Advanced settings a kind of sound supports. */
export function soundParamsFor(sound: SoundDef): PluginParam[] {
  const ids =
    sound.kind === 'drums' || sound.kind === 'fx' ? ['brightness', 'volume']
    : sound.kind === 'sampler' ? ['attack', 'release', 'brightness', 'volume']
    : sound.kind === 'pluck' ? ['brightness', 'volume']
    : ['attack', 'decay', 'sustain', 'release', 'brightness', 'detune', 'volume'];
  return SOUND_PARAMS.filter((p) => ids.includes(p.id));
}

/** The value of one setting: the user's change, else the sound's own default, else its envelope, else generic. */
export function soundParamValue(sound: SoundDef, user: Record<string, number> | undefined, id: string): number {
  if (user?.[id] !== undefined) return user[id];
  if (sound.params?.[id] !== undefined) return sound.params[id];
  const env = (sound.options?.envelope ?? {}) as Record<string, number>;
  if (env[id] !== undefined) return env[id];
  if (sound.kind === 'sampler' && id === 'release') return 1;
  return SOUND_PARAMS.find((p) => p.id === id)?.default ?? 0;
}

// ---------- playing ----------

/** Everything the scheduler needs from a sound, independent of how it is made. */
export interface Instrument {
  trigger(midi: number, durationSec: number, time: number, velocity: number): void;
  attack(midi: number, time: number, velocity: number): void;
  release(midi: number, time: number): void;
  /** Plays one note that slides from one pitch to another (portamento). */
  glide(fromMidi: number, toMidi: number, time: number, durationSec: number, glideAtSec: number, glideSec: number, velocity: number): void;
  setParams(params: Record<string, number> | undefined): void;
  /** Sound Palette; new notes use it at once (Loop on = you hear every change). */
  setPalette(palette: SoundPalette | undefined): void;
  /** Drum kits: each drum's own palette and effects. */
  setDrumFx?(fx: DrumFx | undefined): void;
  /** True when a sample sound is played by a synth stand-in because its samples were not loaded yet. */
  readonly fallback?: boolean;
  releaseAll(): void;
  dispose(): void;
}

const midiToHz = (m: number) => Tone.Frequency(m, 'midi').toFrequency();

export function createInstrument(soundId: string, destination: Tone.InputNode, params?: Record<string, number>, palette?: SoundPalette, drumFx?: DrumFx): Instrument {
  const inst = makeInstrument(soundId, destination, params, palette, drumFx);
  const sound = getSound(soundId);
  if (sound.kind === 'drums' || sound.kind === 'fx' || sound.category === 'drums') return inst;
  // "Deeper": every note of the sound moves down (or up) by whole steps, so a bass can be made really low.
  let shift = Math.round(params?.shift ?? sound.params?.shift ?? 0);
  const sh = (m: number) => Math.max(0, Math.min(127, m + shift));
  return {
    ...inst,
    trigger: (m, d, t, v) => inst.trigger(sh(m), d, t, v),
    attack: (m, t, v) => inst.attack(sh(m), t, v),
    release: (m, t) => inst.release(sh(m), t),
    glide: (a, b, ...rest) => inst.glide(sh(a), sh(b), ...rest),
    setParams: (u) => {
      shift = Math.round(u?.shift ?? sound.params?.shift ?? 0);
      inst.setParams(u);
    },
  };
}

function makeInstrument(soundId: string, destination: Tone.InputNode, params?: Record<string, number>, palette?: SoundPalette, drumFx?: DrumFx): Instrument {
  const sound = getSound(soundId);
  // source -> tone (low-pass) -> [smooth -> buzz -> shelf -> wobble] -> volume -> destination
  // The bracketed palette part is only made once the palette is moved from the middle: those nodes run
  // all the time, and with several instruments they made playback too heavy.
  const volume = new Tone.Volume(sound.volume).connect(destination);
  const tone = new Tone.Filter({ type: 'lowpass', frequency: 18000, Q: 0.5 }).connect(volume);
  let pc: { vibrato: Tone.Vibrato; shelf: Tone.Filter; buzz: DriveStage; smooth: Tone.Filter } | null = null;
  const ctx = Tone.getContext();
  const makePaletteChain = () => {
    const prev = Tone.getContext();
    if (prev !== ctx) Tone.setContext(ctx);
    try {
      const vibrato = new Tone.Vibrato({ frequency: 5, depth: 0, wet: 0 }).connect(volume);
      const shelf = new Tone.Filter({ type: 'highshelf', frequency: 2500, gain: 0 }).connect(vibrato);
      const buzz = new DriveStage();
      buzz.output.connect(shelf);
      const smooth = new Tone.Filter({ type: 'lowpass', frequency: 18000, Q: 0, rolloff: -12 }).connect(buzz.input);
      tone.disconnect();
      tone.connect(smooth);
      pc = { vibrato, shelf, buzz, smooth };
    } finally {
      if (prev !== ctx) Tone.setContext(prev);
    }
  };
  let user = params;
  let pal = palette;
  const value = (id: string) => paletteParams((k) => soundParamValue(sound, user, k), pal)(id);
  /** The parts every kind shares: palette chain, brightness and volume. */
  const applyCommon = () => {
    if (!pc && !isCentered(pal)) makePaletteChain();
    if (pc) {
      const c = paletteChain(pal);
      pc.shelf.gain.rampTo(c.shelfDb, 0.05);
      pc.smooth.frequency.rampTo(c.smoothHz, 0.05);
      // Buzzy: a real drive, from warm to hard and electric
      pc.buzz.setMix(Math.min(1, c.buzz * 1.5));
      pc.buzz.setDrive(0.15 + 0.85 * c.buzz);
      pc.buzz.setTone(5000 + 9000 * (1 - c.buzz));
      pc.vibrato.frequency.rampTo(c.vibratoHz, 0.05);
      pc.vibrato.depth.rampTo(c.vibratoDepth, 0.05);
      pc.vibrato.wet.value = c.vibratoDepth > 0 ? 1 : 0;
    }
    tone.frequency.rampTo(value('brightness'), 0.05);
    volume.volume.rampTo(sound.volume + value('volume'), 0.05);
  };
  const disposeChain = () => {
    if (pc) Object.values(pc).forEach((n) => n.dispose());
    tone.dispose();
    volume.dispose();
  };

  if (sound.kind === 'drums') {
    const kit = createDrumKit(sound.options as DrumKitOptions, tone);
    kit.setMix(user);
    kit.setFx(drumFx);
    applyCommon();
    return {
      trigger: (m, _d, t, vel) => kit.hit(m, t, vel),
      attack: (m, t, vel) => kit.hit(m, t, vel),
      release: () => undefined,
      glide: (from, _to, t, _d, _a, _g, vel) => kit.hit(from, t, vel),
      setParams: (u) => {
        user = u;
        kit.setMix(u);
        applyCommon();
      },
      setPalette: (p) => {
        pal = p;
        applyCommon();
      },
      setDrumFx: (fx) => kit.setFx(fx),
      releaseAll: () => undefined,
      dispose: () => {
        kit.dispose();
        disposeChain();
      },
    };
  }

  if (sound.kind === 'fx') {
    // One note = one effect; its length is the effect's length.
    const fx = createFx((sound.options?.type ?? 'riser') as FxType, tone);
    applyCommon();
    return {
      trigger: (m, d, t, vel) => fx.play(m, d, t, vel),
      attack: (m, t, vel) => fx.play(m, 2, t, vel), // a key press plays two seconds
      release: () => undefined,
      glide: (from, _to, t, d, _a, _g, vel) => fx.play(from, d, t, vel),
      setParams: (u) => {
        user = u;
        applyCommon();
      },
      setPalette: (p) => {
        pal = p;
        applyCommon();
      },
      releaseAll: () => fx.stopAll(),
      dispose: () => {
        fx.dispose();
        disposeChain();
      },
    };
  }

  const glideVoice = new Tone.Synth({
    oscillator: { type: sound.glide.oscillator as 'sine' },
    envelope: { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.4 },
  }).connect(tone);
  glideVoice.volume.value = sound.kind === 'sampler' ? -6 : 0;

  const glide: Instrument['glide'] = (fromMidi, toMidi, time, durationSec, glideAtSec, glideSec, velocity) => {
    glideVoice.portamento = 0;
    glideVoice.triggerAttack(midiToHz(fromMidi), time, velocity);
    glideVoice.portamento = glideSec;
    glideVoice.setNote(midiToHz(toMidi), time + glideAtSec);
    glideVoice.triggerRelease(time + durationSec);
  };

  // ---- "Synth" settings: stereo spread, filter envelope (any melodic sound), unison / octave layer / glide ----
  const guarded = <T,>(make: () => T): T => {
    const prev = Tone.getContext();
    if (prev !== ctx) Tone.setContext(ctx);
    try {
      return make();
    } finally {
      if (prev !== ctx) Tone.setContext(prev);
    }
  };
  // After the volume: [drive] -> [low boost] -> [stereo spread], each made only once it is used
  let chorus: Tone.Chorus | null = null;
  let drive: DriveStage | null = null;
  let lowShelf: Tone.Filter | null = null;
  const rewire = () => {
    volume.disconnect();
    const parts: Tone.InputNode[] = [];
    if (drive) parts.push(drive.input);
    if (lowShelf) parts.push(lowShelf);
    if (chorus) parts.push(chorus);
    let from: Tone.ToneAudioNode = volume;
    for (const p of parts) {
      from.connect(p);
      from = p === drive?.input ? drive.output : (p as Tone.ToneAudioNode);
    }
    from.connect(destination);
  };
  const applySpread = () => {
    const sp = value('spread');
    const dr = value('drive');
    const lb = value('lowBoost');
    let changed = false;
    if (!chorus && sp > 0.001) ((chorus = guarded(() => new Tone.Chorus({ frequency: 0.6, delayTime: 4, depth: 0.4, spread: 180, wet: 0 }).start())), (changed = true));
    if (!drive && dr > 0.001) ((drive = guarded(() => new DriveStage())), (changed = true));
    if (!lowShelf && lb > 0.05) ((lowShelf = guarded(() => new Tone.Filter({ type: 'lowshelf', frequency: 90, gain: 0 }))), (changed = true));
    if (changed) rewire();
    chorus?.wet.rampTo(Math.min(1, sp), 0.05);
    if (drive) {
      drive.setMix(Math.min(1, dr * 1.4));
      drive.setDrive(0.15 + 0.85 * dr);
      drive.setTone(2500 + 9000 * (1 - dr));
    }
    lowShelf?.gain.rampTo(lb, 0.05);
  };

  // Sub oscillator: a sine one or two octaves under each note; "punch" drops its pitch quickly like an 808
  let subs: Tone.Synth[] | null = null;
  let subNext = 0;
  const subHeld = new Map<number, Tone.Synth>();
  const subVoice = () => {
    if (!subs) subs = guarded(() => Array.from({ length: 6 }, () => new Tone.Synth({ oscillator: { type: 'sine' } }).connect(tone)));
    const v = subs[subNext++ % subs.length];
    v.envelope.attack = Math.max(0.003, value('attack'));
    v.envelope.decay = value('decay');
    v.envelope.sustain = value('sustain');
    v.envelope.release = Math.min(2, value('release'));
    v.volume.value = -4;
    return v;
  };
  const subStart = (m: number, t: number, vel: number, dur?: number) => {
    const lvl = value('subLevel');
    if (lvl < 0.01) return;
    const f = midiToHz(m) * Math.pow(2, Math.round(value('subOctave')));
    const v = subVoice();
    const punch = value('punch');
    v.triggerAttack(f * (punch > 0.01 ? Math.pow(2, punch * 2) : 1), t, vel * lvl);
    if (punch > 0.01) v.frequency.exponentialRampToValueAtTime(f, t + 0.03 + punch * 0.05);
    if (dur !== undefined) v.triggerRelease(t + dur);
    else subHeld.set(m, v);
  };
  const subStop = (m: number, t: number) => {
    subHeld.get(m)?.triggerRelease(t);
    subHeld.delete(m);
  };
  /** Filter envelope: + starts bright and closes (pluck, wah), − starts dark and opens (swell). */
  const filterEnv = (t: number) => {
    const amt = value('filterEnv');
    if (Math.abs(amt) < 0.01) return;
    const base = value('brightness');
    const lo = Math.max(150, base * Math.pow(2, -6 * Math.abs(amt)));
    const [from, to] = amt > 0 ? [base, lo] : [lo, base];
    tone.frequency.cancelScheduledValues(t);
    tone.frequency.setValueAtTime(from, t);
    tone.frequency.exponentialRampToValueAtTime(to, t + value('filterEnvTime'));
  };
  /** Unison copies (spread over ±detune cents) plus one octave layer: [frequency, velocity] pairs. */
  const layerVoices = (m: number, vel: number): [number, number][] => {
    const base = midiToHz(m);
    const n = Math.max(1, Math.min(16, Math.round(value('unison'))));
    const det = value('unisonDetune');
    const g = 1 / Math.sqrt(n);
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const c = n === 1 ? 0 : (i / (n - 1) - 0.5) * 2 * det;
      out.push([base * Math.pow(2, c / 1200), vel * g]);
    }
    const oct = Math.round(value('octave'));
    const mix = value('layerMix');
    if (oct !== 0 && mix > 0.001) out.push([base * Math.pow(2, oct), vel * mix]);
    return out;
  };

  let applySource: (v: (id: string) => number) => void = () => undefined;
  const apply = () => {
    applyCommon();
    applySource(value);
    applySpread();
  };
  const setParams = (u: Record<string, number> | undefined) => {
    user = u;
    apply();
  };
  const setPalette = (p: SoundPalette | undefined) => {
    pal = p;
    apply();
  };
  const disposeCommon = () => {
    glideVoice.dispose();
    chorus?.dispose();
    drive?.dispose();
    lowShelf?.dispose();
    subs?.forEach((v) => v.dispose());
    disposeChain();
  };

  if (sound.kind === 'pluck') {
    const pool = Array.from({ length: 6 }, () => new Tone.PluckSynth(sound.options ?? {}).connect(tone));
    let next = 0;
    const active = new Map<number, Tone.PluckSynth>();
    // A pluck voice cannot be started earlier than a start already planned on it (Tone throws):
    // take the next voice that is free at time t, and if none is, nudge the time just after its last start.
    const lastStart = pool.map(() => 0);
    const voice = (t: number): [Tone.PluckSynth, number] => {
      for (let k = 0; k < pool.length; k++) {
        const i = (next + k) % pool.length;
        if (lastStart[i] < t) {
          next = i + 1;
          lastStart[i] = t;
          return [pool[i], t];
        }
      }
      const i = next++ % pool.length;
      lastStart[i] += 0.001;
      return [pool[i], lastStart[i]];
    };
    apply();
    return {
      trigger: (m, d, t) => {
        const [v, at] = voice(t);
        filterEnv(at);
        v.triggerAttackRelease(midiToHz(m), d, at);
      },
      attack: (m, t) => {
        const [v, at] = voice(t);
        filterEnv(at);
        active.set(m, v);
        v.triggerAttack(midiToHz(m), at);
      },
      release: (m, t) => {
        active.get(m)?.triggerRelease(t);
        active.delete(m);
      },
      glide,
      setParams,
      setPalette,
      releaseAll: () => pool.forEach((v) => v.triggerRelease()),
      dispose: () => {
        pool.forEach((v) => v.dispose());
        disposeCommon();
      },
    };
  }

  let poly: Tone.PolySynth | Tone.Sampler;
  const samples = sound.kind === 'sampler' && sound.samples ? ready.get(sound.samples) : undefined;
  if (samples) {
    const sampler = new Tone.Sampler({ urls: samples, release: 1 }).connect(tone);
    applySource = (v) => {
      sampler.attack = v('attack');
      sampler.release = v('release');
    };
    poly = sampler;
  } else {
    let synth: Tone.PolySynth;
    if (sound.kind === 'sampler') {
      // Fallback while samples are missing.
      synth = new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'triangle' }, envelope: { attack: 0.005, decay: 0.8, sustain: 0.2, release: 0.8 } });
    } else if (sound.kind === 'fm') synth = new Tone.PolySynth(Tone.FMSynth, sound.options as Partial<Tone.FMSynthOptions>);
    else if (sound.kind === 'mono') synth = new Tone.PolySynth(Tone.MonoSynth, sound.options as Partial<Tone.MonoSynthOptions>);
    else if (sound.kind === 'membrane') synth = new Tone.PolySynth(Tone.MembraneSynth, sound.options as Partial<Tone.MembraneSynthOptions>);
    else synth = new Tone.PolySynth(Tone.Synth, sound.options as Partial<Tone.SynthOptions>);
    synth.maxPolyphony = 48; // unison copies need room
    synth.connect(tone);
    if (sound.kind !== 'sampler') {
      applySource = (v) => {
        const opts = {
          detune: v('detune'),
          envelope: { attack: v('attack'), decay: v('decay'), sustain: v('sustain'), release: v('release') },
        } as Partial<Tone.SynthOptions>;
        synth.set(opts);
        if (mono) {
          mono.set(opts as never);
          mono.portamento = v('glide');
        }
      };
    }
    poly = synth;
  }
  // Glide: one voice that slides from note to note (synth sounds only), made when Glide is above 0
  const canGlide = sound.kind === 'synth' || sound.kind === 'fm' || sound.kind === 'mono';
  let mono: Tone.Synth | Tone.FMSynth | Tone.MonoSynth | null = null;
  const gliding = () => canGlide && value('glide') > 0.001;
  const monoVoice = () => {
    if (!mono) {
      mono = guarded(() =>
        sound.kind === 'fm' ? new Tone.FMSynth(sound.options as Partial<Tone.FMSynthOptions>)
        : sound.kind === 'mono' ? new Tone.MonoSynth(sound.options as Partial<Tone.MonoSynthOptions>)
        : new Tone.Synth(sound.options as Partial<Tone.SynthOptions>),
      );
      mono.connect(tone);
      applySource(value);
    }
    mono.portamento = value('glide');
    return mono;
  };
  const held = new Map<number, number[]>(); // key -> frequencies started for it
  apply();

  return {
    fallback: sound.kind === 'sampler' && !samples,
    trigger: (m, d, t, vel) => {
      filterEnv(t);
      subStart(m, t, vel, d);
      if (gliding()) return monoVoice().triggerAttackRelease(midiToHz(m), d, t, vel);
      for (const [f, v] of layerVoices(m, vel)) poly.triggerAttackRelease(f, d, t, v);
    },
    attack: (m, t, vel) => {
      filterEnv(t);
      subStart(m, t, vel);
      if (gliding()) return void monoVoice().triggerAttack(midiToHz(m), t, vel);
      const voices = layerVoices(m, vel);
      held.set(m, voices.map(([f]) => f));
      for (const [f, v] of voices) poly.triggerAttack(f, t, v);
    },
    release: (m, t) => {
      subStop(m, t);
      if (mono && gliding()) mono.triggerRelease(t);
      for (const f of held.get(m) ?? [midiToHz(m)]) poly.triggerRelease(f, t);
      held.delete(m);
    },
    glide,
    setParams,
    setPalette,
    releaseAll: () => {
      poly.releaseAll();
      mono?.triggerRelease();
      subs?.forEach((v) => v.triggerRelease());
      subHeld.clear();
      held.clear();
      glideVoice.triggerRelease();
    },
    dispose: () => {
      poly.dispose();
      mono?.dispose();
      disposeCommon();
    },
  };
}
