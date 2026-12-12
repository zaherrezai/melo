import * as Tone from 'tone';
import type { EffectRegion } from '../models';
import { crushCurve } from './plugins/builtin';

/**
 * Effect regions of one Arrange row (see models/Region.ts), as one always-present chain after the row's
 * effects. Outside a region every stage is neutral; a region automates its stage from its start to its end
 * and then puts it back. All nodes are made in the constructor (needed for offline rendering).
 *
 *   input -> pitch up -> pitch down -> low-pass -> high-pass -> [dry | distortion | bit crush] -> pan -> gate -> fade -> output
 *                                                                                └─> echo send -> echo -> output
 */

const OPEN = 20000;
const WINDOW = 0.06; // pitch shifter grain size (s)

/** Tone.PitchShift keeps its speed in a private signal; we ramp it to bend the pitch smoothly. */
type Shifter = Tone.PitchShift;
const speedOf = (s: Shifter) => (s as unknown as { _frequency: Tone.Signal<'frequency'> })._frequency;
const shiftSpeed = (semis: number) =>
  (semis < 0 ? Math.pow(2, (semis - 1) / 12) + 1 : Math.pow(2, semis / 12) - 1) * (1.2 / WINDOW);

export class RegionFx {
  readonly input = new Tone.Gain();
  readonly output = new Tone.Gain();
  private up = new Tone.PitchShift({ pitch: 0.001, windowSize: WINDOW, wet: 0 }) 
  private down = new Tone.PitchShift({ pitch: -0.001, windowSize: WINDOW, wet: 0 }) 
  private lp = new Tone.Filter({ type: 'lowpass', frequency: OPEN, Q: 0.8, rolloff: -24 });
  private hp = new Tone.Filter({ type: 'highpass', frequency: 10, Q: 0.7 });
  private dry = new Tone.Gain(1);
  private dist = new Tone.Distortion({ distortion: 0.9, wet: 1, oversample: '2x' });
  private distOut = new Tone.Gain(0);
  private crusher = new Tone.WaveShaper(crushCurve(3), 4096);
  private crushOut = new Tone.Gain(0);
  private panner = new Tone.Panner({ pan: 0, channelCount: 2 }); // channelCount 2: Tone's default 1 would make the row mono
  private gate = new Tone.Gain(1);
  private fade = new Tone.Gain(1);
  private send = new Tone.Gain(0);
  private echo = new Tone.FeedbackDelay({ delayTime: 0.3, feedback: 0.45, wet: 1 });

  constructor() {
    this.input.chain(this.up, this.down, this.lp, this.hp, this.dry, this.panner, this.gate, this.fade, this.output);
    this.hp.chain(this.dist, this.distOut, this.panner);
    this.hp.chain(this.crusher, this.crushOut, this.panner);
    this.fade.connect(this.send);
    this.send.chain(this.echo, this.output);
  }

  /** Everything neutral (song start, every loop). */
  reset(time: number): void {
    const set = (p: Tone.Param<any> | Tone.Signal<any>, v: number) => {
      p.cancelScheduledValues(time);
      p.setValueAtTime(v, time);
    };
    set(this.up.wet, 0);
    set(this.down.wet, 0);
    set(this.lp.frequency, OPEN);
    set(this.hp.frequency, 10);
    set(this.panner.pan, 0);
    set(this.gate.gain, 1);
    set(this.fade.gain, 1);
    set(this.send.gain, 0);
    set(this.dry.gain, 1);
    set(this.distOut.gain, 0);
    set(this.crushOut.gain, 0);
  }

  /** Schedules one region from `t` (audio time); `spb` = seconds per beat. */
  apply(r: EffectRegion, t: number, spb: number): void {
    const len = Math.max(0.05, r.length * spb);
    const end = t + len;
    const a = Math.min(1, Math.max(0.05, r.amount));
    switch (r.type) {
      case 'slideUp':
        return this.bend(this.up, 12 * a, t, len, 1);
      case 'slideDown':
        return this.bend(this.down, -12 * a, t, len, 1);
      case 'tapeStop': {
        this.bend(this.down, -24 * a, t, len, 1.8);
        this.ramp(this.fade.gain, 1, 0.02, t, end, 'exp', 1);
        this.ramp(this.lp.frequency, OPEN, 600, t, end, 'exp', OPEN);
        return;
      }
      case 'filterClose':
        return this.ramp(this.lp.frequency, OPEN, OPEN * Math.pow(0.01, a), t, end, 'exp', OPEN);
      case 'filterOpen':
        return this.ramp(this.lp.frequency, OPEN * Math.pow(0.01, a), OPEN, t, end, 'exp', OPEN);
      case 'radio': {
        this.ramp(this.hp.frequency, 10, 250 + 750 * a, t, t + Math.min(0.08, len), 'exp', 10, end);
        this.ramp(this.lp.frequency, OPEN, 4500 - 2000 * a, t, t + Math.min(0.08, len), 'exp', OPEN, end);
        return;
      }
      case 'fadeIn':
        return this.ramp(this.fade.gain, 1 - a, 1, t, end, 'lin');
      case 'fadeOut':
        return this.ramp(this.fade.gain, 1, 1 - a, t, end, 'lin', 1);
      case 'stutter':
        return this.chop(t, end, spb * 0.125, 0.5, a);
      case 'gate':
        return this.chop(t, end, spb * 0.25, 0.55, a);
      case 'pan': {
        const p = this.panner.pan;
        p.cancelScheduledValues(t);
        p.setValueAtTime(0, t);
        const step = spb / 8;
        for (let x = step; x < len; x += step) p.linearRampToValueAtTime(0.9 * a * Math.sin((2 * Math.PI * x) / (2 * spb)), t + x);
        p.linearRampToValueAtTime(0, end);
        return;
      }
      case 'distort':
      case 'crush': {
        const out = r.type === 'distort' ? this.distOut.gain : this.crushOut.gain;
        const level = r.type === 'distort' ? 0.35 * a : 0.9 * a; // distortion is much louder: matched by ear-level numbers
        this.ramp(out, 0, level, t, t + 0.01, 'lin', 0, end);
        this.ramp(this.dry.gain, 1, 1 - 0.9 * a, t, t + 0.01, 'lin', 1, end);
        return;
      }
      case 'echoThrow': {
        this.echo.delayTime.setValueAtTime(spb * 0.75, t);
        const g = this.send.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(0, t);
        g.linearRampToValueAtTime(0.85 * a, t + 0.02);
        g.setValueAtTime(0.85 * a, Math.max(t + 0.02, end - 0.02));
        g.linearRampToValueAtTime(0, end); // the echoes keep ringing after the region
        return;
      }
    }
  }

  /** Bends the pitch from 0 to `semis` over the region, then jumps back. `curve` > 1 = slow start, fast end. */
  private bend(s: Shifter, semis: number, t: number, len: number, curve: number): void {
    const f = speedOf(s);
    const wet = s.wet;
    const zero = semis < 0 ? -0.001 : 0.001;
    f.cancelScheduledValues(t);
    wet.cancelScheduledValues(t);
    f.setValueAtTime(shiftSpeed(zero), t);
    wet.setValueAtTime(0, t);
    wet.linearRampToValueAtTime(1, t + 0.01);
    const steps = 24;
    for (let i = 1; i <= steps; i++) f.linearRampToValueAtTime(shiftSpeed(zero + (semis - zero) * Math.pow(i / steps, curve)), t + (len * i) / steps);
    const end = t + len;
    wet.setValueAtTime(1, Math.max(t + 0.01, end - 0.01));
    wet.linearRampToValueAtTime(0, end);
    f.setValueAtTime(shiftSpeed(zero), end + 0.001);
  }

  /** from -> to over [t, until]; puts `back` at `backAt` (default: the end). */
  private ramp(p: Tone.Param<any> | Tone.Signal<any>, from: number, to: number, t: number, until: number, kind: 'lin' | 'exp', back?: number, backAt?: number): void {
    p.cancelScheduledValues(t);
    p.setValueAtTime(from, t);
    if (kind === 'exp') p.exponentialRampToValueAtTime(Math.max(0.0001, to), until);
    else p.linearRampToValueAtTime(to, until);
    const at = backAt ?? until;
    if (back !== undefined) p.setValueAtTime(back, at + 0.001);
  }

  /** Volume on/off steps (stutter, gate). */
  private chop(t: number, end: number, step: number, duty: number, depth: number): void {
    const g = this.gate.gain;
    const low = 1 - depth;
    g.cancelScheduledValues(t);
    g.setValueAtTime(1, t);
    for (let x = t; x < end - 0.001; x += step) {
      g.setValueAtTime(1, x);
      g.setValueAtTime(1, x + step * duty);
      g.linearRampToValueAtTime(low, Math.min(end, x + step * duty + 0.004));
      g.setValueAtTime(low, Math.min(end, x + step - 0.004));
      g.linearRampToValueAtTime(1, Math.min(end, x + step));
    }
    g.setValueAtTime(1, end + 0.001);
  }

  dispose(): void {
    [this.dry, this.dist, this.distOut, this.crusher, this.crushOut].forEach((n) => n.dispose());
    [this.input, this.output, this.up, this.down, this.lp, this.hp, this.panner, this.gate, this.fade, this.send, this.echo].forEach((n) => n.dispose());
  }
}
