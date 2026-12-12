import * as Tone from 'tone';
import presets from './presets.json';

export interface PresetDef {
  id: string;
  icon: string;
  kind: 'sampler' | 'synth' | 'fm' | 'mono' | 'pluck';
  options?: Record<string, unknown>;
  glide: { oscillator: string };
  volume: number;
}

export const PRESETS: PresetDef[] = presets.instruments as PresetDef[];

export function getPreset(id: string): PresetDef {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

/** Everything the scheduler needs from a sound, independent of how it is made. */
export interface Instrument {
  trigger(midi: number, durationSec: number, time: number, velocity: number): void;
  attack(midi: number, time: number, velocity: number): void;
  release(midi: number, time: number): void;
  /** Plays one note that slides from one pitch to another (portamento). */
  glide(fromMidi: number, toMidi: number, time: number, durationSec: number, glideAtSec: number, glideSec: number, velocity: number): void;
  releaseAll(): void;
  dispose(): void;
}

// ---- piano samples (loaded once, reused by every piano instance, also in offline rendering) ----

const PIANO_NOTES = ['A', 'C', 'Ds', 'Fs'];
const PIANO_OCTAVES = [1, 2, 3, 4, 5, 6, 7];
let pianoBuffers: Tone.ToneAudioBuffers | null = null;
let pianoLoad: Promise<boolean> | null = null;

function pianoUrlMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const o of PIANO_OCTAVES) for (const n of PIANO_NOTES) map[`${n.replace('s', '#')}${o}`] = `${n}${o}.mp3`;
  return map;
}

/** Loads the real piano recordings. Resolves false if they could not be loaded (a synth is used instead). */
export function loadPianoSamples(): Promise<boolean> {
  if (pianoLoad) return pianoLoad;
  pianoLoad = new Promise<boolean>((resolve) => {
    const buffers = new Tone.ToneAudioBuffers({
      urls: pianoUrlMap(),
      baseUrl: `${import.meta.env.BASE_URL}samples/piano/`,
      onload: () => {
        pianoBuffers = buffers;
        resolve(true);
      },
      onerror: (e) => {
        console.warn('Piano samples failed to load; using a synth fallback.', e);
        resolve(false);
      },
    });
  });
  return pianoLoad;
}

function pianoSamplerUrls(): Record<string, AudioBuffer> {
  const urls: Record<string, AudioBuffer> = {};
  if (!pianoBuffers) return urls;
  for (const key of Object.keys(pianoUrlMap())) {
    const buf = pianoBuffers.get(key).get();
    if (buf) urls[key] = buf;
  }
  return urls;
}

const midiToHz = (m: number) => Tone.Frequency(m, 'midi').toFrequency();

// ---- factory ----

export function createInstrument(presetId: string, destination: Tone.InputNode): Instrument {
  const preset = getPreset(presetId);
  const volume = new Tone.Volume(preset.volume).connect(destination);

  const glideVoice = new Tone.Synth({
    oscillator: { type: preset.glide.oscillator as 'sine' },
    envelope: { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.4 },
  }).connect(volume);
  glideVoice.volume.value = preset.kind === 'sampler' ? -6 : 0;

  const glide: Instrument['glide'] = (fromMidi, toMidi, time, durationSec, glideAtSec, glideSec, velocity) => {
    glideVoice.portamento = 0;
    glideVoice.triggerAttack(midiToHz(fromMidi), time, velocity);
    glideVoice.portamento = glideSec;
    glideVoice.setNote(midiToHz(toMidi), time + glideAtSec);
    glideVoice.triggerRelease(time + durationSec);
  };

  const disposeCommon = () => {
    glideVoice.dispose();
    volume.dispose();
  };

  if (preset.kind === 'pluck') {
    const pool = Array.from({ length: 6 }, () => new Tone.PluckSynth(preset.options ?? {}).connect(volume));
    let next = 0;
    const active = new Map<number, Tone.PluckSynth>();
    const voice = () => pool[next++ % pool.length];
    return {
      trigger: (m, d, t) => voice().triggerAttackRelease(midiToHz(m), d, t),
      attack: (m, t) => {
        const v = voice();
        active.set(m, v);
        v.triggerAttack(midiToHz(m), t);
      },
      release: (m, t) => {
        active.get(m)?.triggerRelease(t);
        active.delete(m);
      },
      glide,
      releaseAll: () => pool.forEach((v) => v.triggerRelease()),
      dispose: () => {
        pool.forEach((v) => v.dispose());
        disposeCommon();
      },
    };
  }

  let poly: Tone.PolySynth | Tone.Sampler;
  if (preset.kind === 'sampler' && pianoBuffers) {
    poly = new Tone.Sampler({ urls: pianoSamplerUrls(), release: 1 }).connect(volume);
  } else if (preset.kind === 'sampler') {
    // Fallback when samples are unavailable.
    poly = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.005, decay: 0.8, sustain: 0.2, release: 0.8 },
    }).connect(volume);
  } else if (preset.kind === 'fm') {
    poly = new Tone.PolySynth(Tone.FMSynth, preset.options as Partial<Tone.FMSynthOptions>).connect(volume);
  } else if (preset.kind === 'mono') {
    poly = new Tone.PolySynth(Tone.MonoSynth, preset.options as Partial<Tone.MonoSynthOptions>).connect(volume);
  } else {
    poly = new Tone.PolySynth(Tone.Synth, preset.options as Partial<Tone.SynthOptions>).connect(volume);
  }
  if (poly instanceof Tone.PolySynth) poly.maxPolyphony = 24;

  return {
    trigger: (m, d, t, v) => poly.triggerAttackRelease(midiToHz(m), d, t, v),
    attack: (m, t, v) => poly.triggerAttack(midiToHz(m), t, v),
    release: (m, t) => poly.triggerRelease(midiToHz(m), t),
    glide,
    releaseAll: () => {
      poly.releaseAll();
      glideVoice.triggerRelease();
    },
    dispose: () => {
      poly.dispose();
      disposeCommon();
    },
  };
}
