import * as Tone from 'tone';
import presets from './presets.json';
import type { Effects } from '../models';
import { EFFECT_KEYS } from '../models';

interface MacroTarget {
  param: string;
  from: number;
  to: number;
  curve?: 'exp';
}

const MACROS = presets.macros as Record<keyof Effects, MacroTarget[]>;

function mapValue(t: MacroTarget, amount: number): number {
  const a = Math.min(1, Math.max(0, amount));
  if (t.curve === 'exp') return t.from * Math.pow(t.to / t.from, a);
  return t.from + (t.to - t.from) * a;
}

/**
 * Four effects in series: filter -> distortion -> delay -> reverb.
 * Each macro slider maps to several Tone.js settings, as defined in presets.json.
 */
export class EffectChain {
  readonly input: Tone.Gain;
  readonly output: Tone.Gain;
  private filter: Tone.Filter;
  private distortion: Tone.Distortion;
  private delay: Tone.FeedbackDelay;
  private reverb: Tone.Reverb;
  private lastDecay = -1;
  private decayTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(effects: Effects, destination: Tone.InputNode) {
    this.input = new Tone.Gain(1);
    this.output = new Tone.Gain(1);
    this.filter = new Tone.Filter({ type: 'lowpass', frequency: 18000, Q: 0.5 });
    this.distortion = new Tone.Distortion({ distortion: 0, wet: 0, oversample: '2x' });
    this.delay = new Tone.FeedbackDelay({ delayTime: '8n', feedback: 0.2, wet: 0 });
    this.reverb = new Tone.Reverb({ decay: 1.5, wet: 0, preDelay: 0.01 });
    this.input.chain(this.filter, this.distortion, this.delay, this.reverb, this.output);
    this.output.connect(destination);
    this.apply(effects, true);
  }

  /** Resolves once the reverb impulse response is generated (needed before offline rendering). */
  ready(): Promise<void> {
    return this.reverb.ready;
  }

  apply(effects: Effects, immediate = false): void {
    for (const key of EFFECT_KEYS) {
      for (const target of MACROS[key]) this.setParam(target.param, mapValue(target, effects[key]), immediate);
    }
  }

  private setParam(path: string, value: number, immediate: boolean): void {
    switch (path) {
      case 'reverb.wet':
        this.reverb.wet.rampTo(value, 0.05);
        break;
      case 'reverb.decay':
        // Changing decay regenerates the impulse response, so debounce it during slider drags.
        if (Math.abs(value - this.lastDecay) < 0.05) return;
        this.lastDecay = value;
        if (this.decayTimer) clearTimeout(this.decayTimer);
        if (immediate) this.reverb.decay = value;
        else this.decayTimer = setTimeout(() => (this.reverb.decay = value), 150);
        break;
      case 'delay.wet':
        this.delay.wet.rampTo(value, 0.05);
        break;
      case 'delay.feedback':
        this.delay.feedback.rampTo(value, 0.05);
        break;
      case 'distortion.wet':
        this.distortion.wet.rampTo(value, 0.05);
        break;
      case 'distortion.distortion':
        this.distortion.distortion = value;
        break;
      case 'filter.frequency':
        this.filter.frequency.rampTo(value, 0.05);
        break;
      case 'filter.Q':
        this.filter.Q.rampTo(value, 0.05);
        break;
      default:
        console.warn(`Unknown macro target: ${path}`);
    }
  }

  dispose(): void {
    if (this.decayTimer) clearTimeout(this.decayTimer);
    this.input.dispose();
    this.filter.dispose();
    this.distortion.dispose();
    this.delay.dispose();
    this.reverb.dispose();
    this.output.dispose();
  }
}

export function effectsKey(e: Effects): string {
  return EFFECT_KEYS.map((k) => e[k].toFixed(3)).join('|');
}
