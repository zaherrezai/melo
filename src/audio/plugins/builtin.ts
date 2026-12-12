import * as Tone from 'tone';
import type { MeloPlugin, PluginInstance } from './types';
import { registerPlugin } from './registry';

/**
 * Built-in effects. The first four are the fixed Space / Echo / Grit / Tone chain that every
 * sound goes through; the others can be added into slots.
 */

type Settable = Record<string, (v: number) => void>;

function instance(input: Tone.ToneAudioNode, output: Tone.ToneAudioNode, setters: Settable, nodes: Tone.ToneAudioNode[], ready?: () => Promise<void>): PluginInstance {
  return {
    input,
    output,
    setParam: (id, v) => setters[id]?.(v),
    ready,
    dispose: () => nodes.forEach((n) => n.dispose()),
  };
}

const ramp = (sig: { rampTo: (v: number, t: number) => unknown }) => (v: number) => void sig.rampTo(v, 0.05);

export const SPACE: MeloPlugin = {
  id: 'melo.space',
  kind: 'effect',
  source: 'builtin',
  name: 'space',
  techName: 'Reverb',
  params: [
    { id: 'decay', name: 'Decay', min: 0.2, max: 10, default: 1.5, unit: 's', curve: 'exp' },
    { id: 'preDelay', name: 'Pre-delay', min: 0, max: 0.2, default: 0.01, unit: 's' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0, unit: '%' },
  ],
  create() {
    const reverb = new Tone.Reverb({ decay: 1.5, preDelay: 0.01, wet: 0 });
    let timer: ReturnType<typeof setTimeout> | null = null;
    let decay = 1.5;
    // Changing decay or pre-delay rebuilds the reverb sound, so wait until a slider stops moving.
    const later = (fn: () => void) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(fn, 150);
    };
    return instance(
      reverb,
      reverb,
      {
        decay: (v) => {
          if (Math.abs(v - decay) < 0.05) return;
          decay = v;
          later(() => (reverb.decay = v));
        },
        preDelay: (v) => later(() => (reverb.preDelay = v)),
        wet: ramp(reverb.wet),
      },
      [reverb],
      () => reverb.ready,
    );
  },
};

export const ECHO: MeloPlugin = {
  id: 'melo.echo',
  kind: 'effect',
  source: 'builtin',
  name: 'echo',
  techName: 'Delay',
  params: [
    { id: 'time', name: 'Delay time', min: 0.05, max: 1, default: 0.3, unit: 's', curve: 'exp' },
    { id: 'feedback', name: 'Feedback', min: 0, max: 0.9, default: 0.2, unit: '%' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0, unit: '%' },
  ],
  create() {
    const delay = new Tone.FeedbackDelay({ delayTime: 0.3, feedback: 0.2, wet: 0 });
    return instance(delay, delay, { time: ramp(delay.delayTime), feedback: ramp(delay.feedback), wet: ramp(delay.wet) }, [delay]);
  },
};

export const GRIT: MeloPlugin = {
  id: 'melo.grit',
  kind: 'effect',
  source: 'builtin',
  name: 'grit',
  techName: 'Distortion',
  params: [
    { id: 'drive', name: 'Drive', min: 0, max: 1, default: 0, unit: '%' },
    { id: 'tone', name: 'Tone (post filter)', min: 500, max: 18000, default: 18000, unit: 'Hz', curve: 'exp' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0, unit: '%' },
  ],
  create() {
    const dist = new Tone.Distortion({ distortion: 0, wet: 0, oversample: '2x' });
    const post = new Tone.Filter({ type: 'lowpass', frequency: 18000 });
    dist.connect(post);
    return instance(dist, post, { drive: (v) => (dist.distortion = v), tone: ramp(post.frequency), wet: ramp(dist.wet) }, [dist, post]);
  },
};

export const TONE: MeloPlugin = {
  id: 'melo.tone',
  kind: 'effect',
  source: 'builtin',
  name: 'tone',
  techName: 'Filter (low-pass EQ)',
  params: [
    { id: 'cutoff', name: 'Cutoff frequency', min: 100, max: 18000, default: 18000, unit: 'Hz', curve: 'exp' },
    { id: 'resonance', name: 'Resonance (Q)', min: 0.1, max: 15, default: 0.5, curve: 'exp' },
  ],
  create() {
    const filter = new Tone.Filter({ type: 'lowpass', frequency: 18000, Q: 0.5 });
    return instance(filter, filter, { cutoff: ramp(filter.frequency), resonance: ramp(filter.Q) }, [filter]);
  },
};

// ---- extra effects for slots ----

export const SHIMMER: MeloPlugin = {
  id: 'melo.shimmer',
  kind: 'effect',
  source: 'builtin',
  name: 'shimmer',
  techName: 'Chorus',
  icon: 'sparkle',
  simple: { param: 'wet', low: 'plugin.simple.subtle', high: 'plugin.simple.wide' },
  xy: { x: 'rate', y: 'depth' },
  params: [
    { id: 'rate', name: 'Rate', min: 0.1, max: 8, default: 1.5, unit: 'Hz', curve: 'exp' },
    { id: 'depth', name: 'Depth', min: 0, max: 1, default: 0.6, unit: '%' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0.5, unit: '%' },
  ],
  create() {
    const chorus = new Tone.Chorus({ frequency: 1.5, depth: 0.6, delayTime: 3.5, wet: 0.5 }).start();
    return instance(chorus, chorus, { rate: ramp(chorus.frequency), depth: (v) => (chorus.depth = v), wet: ramp(chorus.wet) }, [chorus]);
  },
};

export const WOBBLE: MeloPlugin = {
  id: 'melo.wobble',
  kind: 'effect',
  source: 'builtin',
  name: 'wobble',
  techName: 'Tremolo',
  icon: 'pad',
  simple: { param: 'depth', low: 'plugin.simple.gentle', high: 'plugin.simple.strong' },
  xy: { x: 'rate', y: 'depth' },
  params: [
    { id: 'rate', name: 'Rate', min: 0.5, max: 12, default: 4, unit: 'Hz', curve: 'exp' },
    { id: 'depth', name: 'Depth', min: 0, max: 1, default: 0.5, unit: '%' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 1, unit: '%' },
  ],
  create() {
    const trem = new Tone.Tremolo({ frequency: 4, depth: 0.5, wet: 1 }).start();
    return instance(trem, trem, { rate: ramp(trem.frequency), depth: ramp(trem.depth), wet: ramp(trem.wet) }, [trem]);
  },
};

export const SWEEP: MeloPlugin = {
  id: 'melo.sweep',
  kind: 'effect',
  source: 'builtin',
  name: 'sweep',
  techName: 'Phaser',
  icon: 'loop',
  simple: { param: 'wet', low: 'plugin.simple.subtle', high: 'plugin.simple.strong' },
  xy: { x: 'rate', y: 'wet' },
  params: [
    { id: 'rate', name: 'Rate', min: 0.05, max: 4, default: 0.5, unit: 'Hz', curve: 'exp' },
    { id: 'octaves', name: 'Octaves', min: 1, max: 6, default: 3, step: 0.5 },
    { id: 'base', name: 'Base frequency', min: 100, max: 2000, default: 350, unit: 'Hz', curve: 'exp' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0.5, unit: '%' },
  ],
  create() {
    const phaser = new Tone.Phaser({ frequency: 0.5, octaves: 3, baseFrequency: 350, wet: 0.5 });
    return instance(
      phaser,
      phaser,
      { rate: ramp(phaser.frequency), octaves: (v) => (phaser.octaves = v), base: (v) => (phaser.baseFrequency = v), wet: ramp(phaser.wet) },
      [phaser],
    );
  },
};

/** A strong, warm overdrive for a slot (Grit in the fixed chain is the gentle one). */
export const CRUNCH: MeloPlugin = {
  id: 'melo.crunch',
  kind: 'effect',
  source: 'builtin',
  name: 'crunch',
  techName: 'Overdrive / Distortion',
  icon: 'lead',
  simple: { param: 'drive', low: 'plugin.simple.gentle', high: 'plugin.simple.strong' },
  xy: { x: 'drive', y: 'tone' },
  params: [
    { id: 'drive', name: 'Drive', min: 0, max: 1, default: 0.6, unit: '%' },
    { id: 'tone', name: 'Tone (post filter)', min: 500, max: 12000, default: 4000, unit: 'Hz', curve: 'exp' },
    { id: 'level', name: 'Output level', min: -24, max: 0, default: -8, unit: 'dB' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 1, unit: '%' },
  ],
  create() {
    const pre = new Tone.Gain(Tone.dbToGain(12)); // drives the shaper harder than Grit can
    const dist = new Tone.Distortion({ distortion: 0.6, wet: 1, oversample: '4x' });
    const post = new Tone.Filter({ type: 'lowpass', frequency: 4000, rolloff: -24 });
    const out = new Tone.Gain(Tone.dbToGain(-8));
    pre.chain(dist, post, out);
    return instance(
      pre,
      out,
      { drive: (v) => (dist.distortion = v), tone: ramp(post.frequency), level: (v) => void out.gain.rampTo(Tone.dbToGain(v), 0.05), wet: ramp(dist.wet) },
      [pre, dist, post, out],
    );
  },
};

/** Heavy distortion: the sound is pushed so hard it turns into a fuzzy buzz. */
export const FUZZ: MeloPlugin = {
  id: 'melo.fuzz',
  kind: 'effect',
  source: 'builtin',
  name: 'fuzz',
  techName: 'Fuzz distortion',
  icon: 'lead',
  xy: { x: 'drive', y: 'tone' },
  params: [
    { id: 'drive', name: 'Drive', min: 0, max: 1, default: 0.85, unit: '%' },
    { id: 'tone', name: 'Tone (post filter)', min: 400, max: 10000, default: 2500, unit: 'Hz', curve: 'exp' },
    { id: 'level', name: 'Output level', min: -30, max: 0, default: -14, unit: 'dB' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 1, unit: '%' },
  ],
  create() {
    const pre = new Tone.Gain(Tone.dbToGain(24));
    const dist = new Tone.Distortion({ distortion: 0.85, wet: 1, oversample: '4x' });
    const post = new Tone.Filter({ type: 'lowpass', frequency: 2500, rolloff: -24 });
    const out = new Tone.Gain(Tone.dbToGain(-14));
    pre.chain(dist, post, out);
    return instance(
      pre,
      out,
      { drive: (v) => (dist.distortion = v), tone: ramp(post.frequency), level: (v) => void out.gain.rampTo(Tone.dbToGain(v), 0.05), wet: ramp(dist.wet) },
      [pre, dist, post, out],
    );
  },
};

/** Warm overdrive, like a small amplifier turned up: rounder than Crunch. */
export const DRIVE: MeloPlugin = {
  id: 'melo.drive',
  kind: 'effect',
  source: 'builtin',
  name: 'drive',
  techName: 'Tube-style overdrive (Chebyshev)',
  icon: 'organ',
  xy: { x: 'drive', y: 'wet' },
  params: [
    { id: 'drive', name: 'Input gain', min: 0, max: 24, default: 12, unit: 'dB' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0.8, unit: '%' },
  ],
  create() {
    const pre = new Tone.Gain(Tone.dbToGain(12));
    const cheb = new Tone.Chebyshev({ order: 2, wet: 0.8 });
    const soft = new Tone.Distortion({ distortion: 0.25, wet: 1, oversample: '2x' });
    const out = new Tone.Gain(Tone.dbToGain(-10));
    pre.chain(cheb, soft, out);
    return instance(
      pre,
      out,
      { drive: (v) => {
          pre.gain.rampTo(Tone.dbToGain(v), 0.05);
          out.gain.rampTo(Tone.dbToGain(-4 - v / 2), 0.05);
        }, wet: ramp(cheb.wet) },
      [pre, cheb, soft, out],
    );
  },
};

/** Fewer steps in the sound wave: the gritty sound of old game consoles and cheap samplers. */
export const CRUSH: MeloPlugin = {
  id: 'melo.crush',
  kind: 'effect',
  source: 'builtin',
  name: 'crush',
  techName: 'Bit crusher (wave shaper)',
  icon: 'musicBox',
  xy: { x: 'bits', y: 'wet' },
  params: [
    { id: 'bits', name: 'Bit depth', min: 2, max: 12, default: 4, step: 1 },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0.8, unit: '%' },
  ],
  create() {
    const input = new Tone.Gain();
    const dry = new Tone.Gain(0.2);
    const shaper = new Tone.WaveShaper(crushCurve(4), 4096);
    const wet = new Tone.Gain(0.8);
    const out = new Tone.Gain();
    input.connect(dry);
    input.chain(shaper, wet);
    dry.connect(out);
    wet.connect(out);
    return instance(
      input,
      out,
      {
        bits: (v) => shaper.setMap(crushCurve(Math.round(v))),
        wet: (v) => {
          wet.gain.rampTo(v, 0.05);
          dry.gain.rampTo(1 - v, 0.05);
        },
      },
      [input, dry, shaper, wet, out],
    );
  },
};

/** Maps -1..1 onto 2^bits steps. */
export function crushCurve(bits: number): (x: number) => number {
  const steps = Math.pow(2, bits - 1);
  return (x) => Math.round(x * steps) / steps;
}

/** A swirling, jet-plane sweep. */
export const PHASER: MeloPlugin = {
  id: 'melo.phaser',
  kind: 'effect',
  source: 'builtin',
  name: 'phaser',
  techName: 'Phaser',
  icon: 'loop',
  xy: { x: 'rate', y: 'octaves' },
  params: [
    { id: 'rate', name: 'Rate', min: 0.05, max: 8, default: 0.5, unit: 'Hz', curve: 'exp' },
    { id: 'octaves', name: 'Octaves', min: 0.5, max: 6, default: 3 },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0.7, unit: '%' },
  ],
  create() {
    const ph = new Tone.Phaser({ frequency: 0.5, octaves: 3, baseFrequency: 350, wet: 0.7 });
    return instance(ph, ph, { rate: ramp(ph.frequency), octaves: (v) => (ph.octaves = v), wet: ramp(ph.wet) }, [ph]);
  },
};

/** "Wah": the tone opens up with every loud note, like a guitar wah pedal. */
export const WAH: MeloPlugin = {
  id: 'melo.wah',
  kind: 'effect',
  source: 'builtin',
  name: 'wah',
  techName: 'Auto-wah (envelope filter)',
  icon: 'guitar',
  xy: { x: 'base', y: 'sensitivity' },
  params: [
    { id: 'base', name: 'Base frequency', min: 80, max: 800, default: 200, unit: 'Hz', curve: 'exp' },
    { id: 'sensitivity', name: 'Sensitivity', min: -40, max: 0, default: -10, unit: 'dB' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 1, unit: '%' },
  ],
  create() {
    const w = new Tone.AutoWah({ baseFrequency: 200, octaves: 5, sensitivity: -10, Q: 4, wet: 1 });
    return instance(w, w, { base: (v) => (w.baseFrequency = v), sensitivity: (v) => (w.sensitivity = v), wet: ramp(w.wet) }, [w]);
  },
};

/** Reverb for a slot (the fixed "Space" is in every chain; this one can be added, moved and put on rows/clips). */
export const ROOM: MeloPlugin = {
  id: 'melo.room',
  kind: 'effect',
  source: 'builtin',
  name: 'room',
  techName: 'Reverb',
  icon: 'pad',
  xy: { x: 'decay', y: 'wet' },
  params: [
    { id: 'decay', name: 'Decay', min: 0.3, max: 12, default: 2.5, unit: 's', curve: 'exp' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0.5, unit: '%' },
  ],
  create() {
    const reverb = new Tone.Reverb({ decay: 2.5, preDelay: 0.02, wet: 0.5 });
    let timer: ReturnType<typeof setTimeout> | null = null;
    let decay = 2.5;
    return instance(
      reverb,
      reverb,
      {
        decay: (v) => {
          if (Math.abs(v - decay) < 0.1) return;
          decay = v;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => (reverb.decay = v), 200);
        },
        wet: ramp(reverb.wet),
      },
      [reverb],
      () => reverb.ready,
    );
  },
};

/** Echo for a slot, with the beat-style ping-pong (left / right). */
export const DELAY: MeloPlugin = {
  id: 'melo.delay',
  kind: 'effect',
  source: 'builtin',
  name: 'delay',
  techName: 'Ping-pong delay',
  icon: 'loop',
  xy: { x: 'time', y: 'feedback' },
  params: [
    { id: 'time', name: 'Delay time', min: 0.05, max: 1, default: 0.25, unit: 's', curve: 'exp' },
    { id: 'feedback', name: 'Feedback', min: 0, max: 0.9, default: 0.35, unit: '%' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 0.35, unit: '%' },
  ],
  create() {
    const d = new Tone.PingPongDelay({ delayTime: 0.25, feedback: 0.35, wet: 0.35 });
    return instance(d, d, { time: ramp(d.delayTime), feedback: ramp(d.feedback), wet: ramp(d.wet) }, [d]);
  },
};

/** The classic "DJ filter": cutoff and resonance on one square. */
export const FILTER: MeloPlugin = {
  id: 'melo.filter',
  kind: 'effect',
  source: 'builtin',
  name: 'filter',
  techName: 'Low-pass filter',
  icon: 'sliders',
  xy: { x: 'cutoff', y: 'resonance' },
  params: [
    { id: 'cutoff', name: 'Cutoff frequency', min: 80, max: 18000, default: 2000, unit: 'Hz', curve: 'exp' },
    { id: 'resonance', name: 'Resonance (Q)', min: 0.3, max: 18, default: 2, curve: 'exp' },
  ],
  create() {
    const f = new Tone.Filter({ type: 'lowpass', frequency: 2000, Q: 2, rolloff: -24 });
    return instance(f, f, { cutoff: ramp(f.frequency), resonance: ramp(f.Q) }, [f]);
  },
};

/** Moves the sound higher or lower; dragging it while playing gives a sliding sound. */
export const PITCH: MeloPlugin = {
  id: 'melo.pitch',
  kind: 'effect',
  source: 'builtin',
  name: 'pitch',
  techName: 'Pitch shifter',
  icon: 'slide',
  xy: { x: 'pitch', y: 'wet' },
  params: [
    { id: 'pitch', name: 'Pitch', min: -12, max: 12, default: 5, unit: 'st' },
    { id: 'wet', name: 'Mix (wet)', min: 0, max: 1, default: 1, unit: '%' },
  ],
  create() {
    const p = new Tone.PitchShift({ pitch: 5, wet: 1 });
    return instance(p, p, { pitch: (v) => (p.pitch = v), wet: ramp(p.wet) }, [p]);
  },
};

export const EVEN: MeloPlugin = {
  id: 'melo.even',
  kind: 'effect',
  source: 'builtin',
  name: 'even',
  techName: 'Compressor',
  icon: 'sliders',
  simple: { param: 'threshold', low: 'plugin.simple.strong', high: 'plugin.simple.gentle' },
  xy: { x: 'threshold', y: 'ratio' },
  params: [
    { id: 'threshold', name: 'Threshold', min: -50, max: 0, default: -20, unit: 'dB' },
    { id: 'ratio', name: 'Ratio', min: 1, max: 20, default: 4, curve: 'exp' },
    { id: 'attack', name: 'Attack', min: 0.001, max: 0.5, default: 0.01, unit: 's', curve: 'exp' },
    { id: 'release', name: 'Release', min: 0.02, max: 1, default: 0.2, unit: 's', curve: 'exp' },
    { id: 'makeup', name: 'Makeup gain', min: 0, max: 18, default: 4, unit: 'dB' },
  ],
  create() {
    const comp = new Tone.Compressor({ threshold: -20, ratio: 4, attack: 0.01, release: 0.2 });
    const gain = new Tone.Gain(Tone.dbToGain(4));
    comp.connect(gain);
    return instance(
      comp,
      gain,
      {
        threshold: ramp(comp.threshold),
        ratio: ramp(comp.ratio),
        attack: ramp(comp.attack),
        release: ramp(comp.release),
        makeup: (v) => void gain.gain.rampTo(Tone.dbToGain(v), 0.05),
      },
      [comp, gain],
    );
  },
};

/** The fixed chain under the four simple sliders, in signal order. */
export const CORE_CHAIN: MeloPlugin[] = [TONE, GRIT, ECHO, SPACE];

let registered = false;
export function registerBuiltinPlugins(): void {
  if (registered) return;
  registered = true;
  [SPACE, ECHO, GRIT, TONE, ROOM, DELAY, FILTER, PITCH, CRUNCH, FUZZ, DRIVE, CRUSH, PHASER, WAH, SHIMMER, WOBBLE, SWEEP, EVEN].forEach(registerPlugin);
}
