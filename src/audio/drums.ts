import * as Tone from 'tone';

/**
 * Drum kits made with synthesis (no recordings, so no licence questions).
 * Each lane is one drum; notes use General MIDI drum numbers, so MIDI export and
 * sample-based kits from sound packs (category "drums", recordings keyed by these notes) work the same way.
 */

export interface DrumLane {
  id: string;
  pitch: number; // General MIDI drum note
  key: string; // computer key (physical position)
}

/** Top to bottom as shown in the beat grid. */
export const DRUM_LANES: DrumLane[] = [
  { id: 'openHat', pitch: 46, key: 'KeyF' },
  { id: 'closedHat', pitch: 42, key: 'KeyD' },
  { id: 'clap', pitch: 39, key: 'KeyG' },
  { id: 'snare', pitch: 38, key: 'KeyS' },
  { id: 'rim', pitch: 37, key: 'KeyH' },
  { id: 'highTom', pitch: 50, key: 'KeyK' },
  { id: 'lowTom', pitch: 45, key: 'KeyJ' },
  { id: 'kick', pitch: 36, key: 'KeyA' },
];

export const DRUM_KEYS: Record<string, number> = Object.fromEntries(DRUM_LANES.map((l) => [l.key, l.pitch]));

/** Kit settings (presets.json → instruments[].options for kind "drums"). */
export interface DrumKitOptions {
  kickFreq: number;
  kickDecay: number;
  kickPitchDecay: number;
  kickOctaves: number;
  snareTone: number;
  snareDecay: number;
  snareNoise: 'white' | 'pink' | 'brown';
  snareHighpass: number;
  snareLevel: number; // dB
  clapDecay: number;
  hatFreq: number;
  hatDecay: number;
  openHatDecay: number;
  hatVolume: number;
  tomLow: number;
  tomHigh: number;
  tomDecay: number;
  rimFreq: number;
}

const DEFAULTS: DrumKitOptions = {
  kickFreq: 50,
  kickDecay: 0.45,
  kickPitchDecay: 0.05,
  kickOctaves: 6,
  snareTone: 190,
  snareDecay: 0.2,
  snareNoise: 'white',
  snareHighpass: 1200,
  snareLevel: 0,
  clapDecay: 0.18,
  hatFreq: 320,
  hatDecay: 0.05,
  openHatDecay: 0.35,
  hatVolume: -24,
  tomLow: 105,
  tomHigh: 160,
  tomDecay: 0.35,
  rimFreq: 520,
};

export interface DrumKit {
  hit(pitch: number, time: number, velocity: number): void;
  dispose(): void;
}

export function createDrumKit(options: Partial<DrumKitOptions> | undefined, out: Tone.InputNode): DrumKit {
  const o = { ...DEFAULTS, ...options };
  const nodes: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(n: T) => (nodes.push(n), n);

  const kick = keep(
    new Tone.MembraneSynth({ pitchDecay: o.kickPitchDecay, octaves: o.kickOctaves, envelope: { attack: 0.001, decay: o.kickDecay, sustain: 0, release: 0.05 } }),
  ).connect(out);
  kick.volume.value = -6;

  const snareFilter = keep(new Tone.Filter(o.snareHighpass, 'highpass')).connect(out);
  const snareNoise = keep(new Tone.NoiseSynth({ noise: { type: o.snareNoise }, envelope: { attack: 0.001, decay: o.snareDecay, sustain: 0, release: 0.02 } })).connect(snareFilter);
  const snareBody = keep(new Tone.MembraneSynth({ pitchDecay: 0.01, octaves: 1.5, envelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.02 } })).connect(out);
  snareBody.volume.value = -12;
  snareNoise.volume.value = -13 + o.snareLevel;
  snareBody.volume.value += o.snareLevel;

  const clapFilter = keep(new Tone.Filter({ type: 'bandpass', frequency: 1100, Q: 1.2 })).connect(out);
  const clapBurst = keep(new Tone.NoiseSynth({ envelope: { attack: 0.001, decay: 0.012, sustain: 0, release: 0.005 } })).connect(clapFilter);
  const clapTail = keep(new Tone.NoiseSynth({ envelope: { attack: 0.001, decay: o.clapDecay, sustain: 0, release: 0.02 } })).connect(clapFilter);
  clapBurst.volume.value = -2;
  clapTail.volume.value = -2;

  const hat = (decay: number) => {
    const s = keep(
      new Tone.MetalSynth({ envelope: { attack: 0.001, decay, release: 0.01 }, harmonicity: 5.1, modulationIndex: 32, resonance: 4500, octaves: 1.5 }),
    ).connect(out);
    s.frequency.value = o.hatFreq;
    s.volume.value = o.hatVolume;
    return s;
  };
  const closedHat = hat(o.hatDecay);
  const openHat = hat(o.openHatDecay);

  const tom = () => keep(new Tone.MembraneSynth({ pitchDecay: 0.03, octaves: 2, envelope: { attack: 0.001, decay: o.tomDecay, sustain: 0, release: 0.05 } })).connect(out);
  const lowTom = tom();
  const highTom = tom();
  lowTom.volume.value = highTom.volume.value = -8;
  const rim = keep(new Tone.MembraneSynth({ pitchDecay: 0.005, octaves: 0.5, envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.01 } })).connect(out);
  rim.volume.value = -10;

  // A drum cannot start before its previous hit (a live key press can come "before" scheduled hits): skip that hit.
  const safe = (fn: () => void) => {
    try {
      fn();
    } catch {
      /* overlapping hit, ignored */
    }
  };

  const voices: Record<number, (t: number, v: number) => void> = {
    36: (t, v) => kick.triggerAttackRelease(o.kickFreq, 0.1, t, v),
    38: (t, v) => {
      snareNoise.triggerAttackRelease(0.1, t, v);
      snareBody.triggerAttackRelease(o.snareTone, 0.05, t, v);
    },
    39: (t, v) => {
      for (let i = 0; i < 3; i++) clapBurst.triggerAttackRelease(0.01, t + i * 0.011, v);
      clapTail.triggerAttackRelease(0.05, t + 0.033, v);
    },
    42: (t, v) => {
      openHat.triggerRelease(t); // a closed hat stops an open one, like a real hi-hat
      closedHat.triggerAttackRelease(o.hatFreq, 0.03, t, v);
    },
    46: (t, v) => openHat.triggerAttackRelease(o.hatFreq, o.openHatDecay, t, v),
    45: (t, v) => lowTom.triggerAttackRelease(o.tomLow, 0.1, t, v),
    50: (t, v) => highTom.triggerAttackRelease(o.tomHigh, 0.1, t, v),
    37: (t, v) => rim.triggerAttackRelease(o.rimFreq, 0.02, t, v),
  };

  return {
    hit: (pitch, time, velocity) => {
      const voice = voices[pitch];
      if (voice) safe(() => voice(time, velocity));
    },
    dispose: () => nodes.forEach((n) => n.dispose()),
  };
}
