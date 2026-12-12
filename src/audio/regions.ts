import * as Tone from 'tone';
import type { EffectRegion, RegionType } from '../models';
import { crushCurve, DriveStage } from './plugins/builtin';
import { PluginChain } from './plugins/chain';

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
  // Only the parts a region's type needs are made: a pitch shifter or a distortion runs all the time,
  // even when it does nothing, and every part costs processor time (all parts for every row made playback stutter).
  private up?: Tone.PitchShift;
  private down?: Tone.PitchShift;
  private lp?: Tone.Filter;
  private hp?: Tone.Filter;
  private dry?: Tone.Gain;
  private distOut?: Tone.Gain;
  private crushOut?: Tone.Gain;
  private panner?: Tone.Panner;
  private gate?: Tone.Gain;
  private fade?: Tone.Gain;
  private send?: Tone.Gain;
  private echo?: Tone.FeedbackDelay;
  private nodes: Tone.ToneAudioNode[] = [];
  private extra: { dispose(): unknown }[] = [];

  constructor(readonly type: RegionType) {
    const keep = <T extends Tone.ToneAudioNode>(n: T): T => (this.nodes.push(n), n);
    const ty = type;
    const series: Tone.ToneAudioNode[] = [this.input];
    if (ty === 'slideUp') series.push((this.up = keep(new Tone.PitchShift({ pitch: 0.001, windowSize: WINDOW, wet: 0 }))));
    if (ty === 'slideDown' || ty === 'tapeStop') series.push((this.down = keep(new Tone.PitchShift({ pitch: -0.001, windowSize: WINDOW, wet: 0 }))));
    if (ty === 'tapeStop' || ty === 'filterClose' || ty === 'filterOpen' || ty === 'radio')
      series.push((this.lp = keep(new Tone.Filter({ type: 'lowpass', frequency: OPEN, Q: 0.8, rolloff: -24 }))));
    if (ty === 'radio') series.push((this.hp = keep(new Tone.Filter({ type: 'highpass', frequency: 10, Q: 0.7 }))));
    if (ty === 'distort' || ty === 'crush') {
      // [dry | distortion or bit crush], mixed into one gain
      const from = series[series.length - 1];
      const mix = keep(new Tone.Gain(1));
      this.dry = keep(new Tone.Gain(1));
      from.connect(this.dry!);
      this.dry!.connect(mix);
      if (ty === 'distort') {
        this.distOut = keep(new Tone.Gain(0));
        const drive = new DriveStage();
        drive.setDrive(0.75);
        drive.setTone(5000);
        this.extra.push(drive);
        from.connect(drive.input);
        drive.output.chain(this.distOut!, mix);
      } else {
        this.crushOut = keep(new Tone.Gain(0));
        from.chain(keep(new Tone.WaveShaper(crushCurve(3), 4096)), this.crushOut!, mix);
      }
      series.length = 0;
      series.push(mix);
    }
    if (ty === 'pan') series.push((this.panner = keep(new Tone.Panner({ pan: 0, channelCount: 2 })))); // channelCount 2: Tone's default 1 would make the row mono
    if (ty === 'stutter' || ty === 'gate') series.push((this.gate = keep(new Tone.Gain(1))));
    if (ty === 'tapeStop' || ty === 'fadeIn' || ty === 'fadeOut') series.push((this.fade = keep(new Tone.Gain(1))));
    series.push(this.output);
    for (let i = 1; i < series.length; i++) series[i - 1].connect(series[i]);
    if (ty === 'echoThrow') {
      this.send = keep(new Tone.Gain(0));
      this.echo = keep(new Tone.FeedbackDelay({ delayTime: 0.3, feedback: 0.45, wet: 1 }));
      series[series.length - 2].connect(this.send!);
      this.send!.chain(this.echo!, this.output);
    }
  }

  /** Everything neutral (song start, every loop). */
  reset(time: number): void {
    const set = (p: Tone.Param<any> | Tone.Signal<any> | undefined, v: number) => {
      if (!p) return;
      p.cancelScheduledValues(time);
      p.setValueAtTime(v, time);
    };
    set(this.up?.wet, 0);
    set(this.down?.wet, 0);
    set(this.lp?.frequency, OPEN);
    set(this.hp?.frequency, 10);
    set(this.panner?.pan, 0);
    set(this.gate?.gain, 1);
    set(this.fade?.gain, 1);
    set(this.send?.gain, 0);
    set(this.dry?.gain, 1);
    set(this.distOut?.gain, 0);
    set(this.crushOut?.gain, 0);
  }

  /** Schedules one region from `t` (audio time); `spb` = seconds per beat. */
  apply(r: EffectRegion, t: number, spb: number): void {
    const len = Math.max(0.05, r.length * spb);
    const end = t + len;
    const a = Math.min(1, Math.max(0.05, r.amount));
    if (r.type !== this.type) return; // the type was changed: the stage is made again at the next schedule
    switch (r.type) {
      case 'slideUp':
        return this.bend(this.up!, 12 * a, t, len, 1);
      case 'slideDown':
        return this.bend(this.down!, -12 * a, t, len, 1);
      case 'tapeStop': {
        this.bend(this.down!, -24 * a, t, len, 1.8);
        this.ramp(this.fade!.gain, 1, 0.02, t, end, 'exp', 1);
        this.ramp(this.lp!.frequency, OPEN, 600, t, end, 'exp', OPEN);
        return;
      }
      case 'filterClose':
        return this.ramp(this.lp!.frequency, OPEN, OPEN * Math.pow(0.01, a), t, end, 'exp', OPEN);
      case 'filterOpen':
        return this.ramp(this.lp!.frequency, OPEN * Math.pow(0.01, a), OPEN, t, end, 'exp', OPEN);
      case 'radio': {
        this.ramp(this.hp!.frequency, 10, 250 + 750 * a, t, t + Math.min(0.08, len), 'exp', 10, end);
        this.ramp(this.lp!.frequency, OPEN, 4500 - 2000 * a, t, t + Math.min(0.08, len), 'exp', OPEN, end);
        return;
      }
      case 'fadeIn':
        return this.ramp(this.fade!.gain, 1 - a, 1, t, end, 'lin');
      case 'fadeOut':
        return this.ramp(this.fade!.gain, 1, 1 - a, t, end, 'lin', 1);
      case 'stutter':
        return this.chop(t, end, spb * 0.125, 0.5, a);
      case 'gate':
        return this.chop(t, end, spb * 0.25, 0.55, a);
      case 'pan': {
        const p = this.panner!.pan;
        p.cancelScheduledValues(t);
        p.setValueAtTime(0, t);
        const step = spb / 8;
        for (let x = step; x < len; x += step) p.linearRampToValueAtTime(0.9 * a * Math.sin((2 * Math.PI * x) / (2 * spb)), t + x);
        p.linearRampToValueAtTime(0, end);
        return;
      }
      case 'distort':
      case 'crush': {
        const out = r.type === 'distort' ? this.distOut!.gain : this.crushOut!.gain;
        const level = (r.type === 'distort' ? 0.45 : 0.9) * a; // the drive stage is much louder than the dry sound
        this.ramp(out, 0, level, t, t + 0.01, 'lin', 0, end);
        this.ramp(this.dry!.gain, 1, 1 - 0.9 * a, t, t + 0.01, 'lin', 1, end);
        return;
      }
      case 'echoThrow': {
        this.echo!.delayTime.setValueAtTime(spb * 0.75, t);
        const g = this.send!.gain;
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
    const g = this.gate!.gain;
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
    this.nodes.forEach((n) => n.dispose());
    this.extra.forEach((n) => n.dispose());
    this.input.dispose();
    this.output.dispose();
  }
}

/** One effect box: the row's sound as it is outside the box and, inside it, a crossfade to the effect. */
class BoxStage {
  readonly input = new Tone.Gain(1);
  readonly output = new Tone.Gain(1);
  private dry = new Tone.Gain(1);
  private wet = new Tone.Gain(0);
  readonly chain: PluginChain;

  constructor(box: EffectRegion) {
    this.chain = new PluginChain([{ ...box.plugin!, bypass: false }]);
    this.input.connect(this.dry);
    this.input.connect(this.chain.input);
    this.chain.output.connect(this.wet);
    this.dry.connect(this.output);
    this.wet.connect(this.output);
  }

  reset(time: number): void {
    for (const [g, v] of [[this.dry, 1], [this.wet, 0]] as const) {
      g.gain.cancelScheduledValues(time);
      g.gain.setValueAtTime(v, time);
    }
  }

  apply(box: EffectRegion, t: number, spb: number): void {
    const a = Math.min(1, Math.max(0, box.amount));
    const end = t + box.length * spb;
    const ramp = 0.03;
    for (const [g, on] of [[this.dry, 1 - a], [this.wet, a]] as const) {
      const off = g === this.dry ? 1 : 0;
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.getValueAtTime(t), t);
      g.gain.linearRampToValueAtTime(on, t + ramp);
      g.gain.setValueAtTime(on, end);
      g.gain.linearRampToValueAtTime(off, end + ramp);
    }
  }

  dispose(): void {
    [this.input, this.output, this.dry, this.wet, this.chain].forEach((n) => n.dispose());
  }
}

/** What a stage was made for: a change means making it again. */
const stageKind = (r: EffectRegion) => (r.type === 'effect' ? `effect:${r.plugin?.pluginId}` : r.type);

/**
 * All effect regions of one row (time effects and effect boxes), one small stage per region, in series
 * between the row's effects and its volume. Each stage is neutral outside its region, so overlapping
 * regions stack. Stages are kept by region id: moving or resizing a region, or changing its settings,
 * does not rebuild the sound.
 */
export class RowRegions {
  readonly input = new Tone.Gain(1);
  readonly output = new Tone.Gain(1);
  private stages = new Map<string, { kind: string; stage: RegionFx | BoxStage }>();
  private order = '';

  constructor(regions: EffectRegion[] = []) {
    this.sync(regions);
  }

  /** Makes the stages match the regions (new ones neutral, removed ones freed after their tails). */
  sync(regions: EffectRegion[]): void {
    const list = regions.filter((r) => r.type !== 'effect' || r.plugin);
    let changed = false;
    for (const [id, st] of this.stages) {
      const r = list.find((x) => x.id === id);
      if (!r || stageKind(r) !== st.kind) {
        this.stages.delete(id);
        changed = true;
        st.stage.output.disconnect();
        setTimeout(() => st.stage.dispose(), 3000);
      }
    }
    for (const r of list) {
      const st = this.stages.get(r.id);
      if (st) {
        if (st.stage instanceof BoxStage) st.stage.chain.update([{ ...r.plugin!, bypass: false }]);
        continue;
      }
      const stage = r.type === 'effect' ? new BoxStage(r) : new RegionFx(r.type);
      stage.reset(Tone.now());
      this.stages.set(r.id, { kind: stageKind(r), stage });
      changed = true;
    }
    const order = [...this.stages.keys()].join(',');
    if (!changed && order === this.order) return;
    this.order = order;
    // input -> stage -> stage -> ... -> output
    this.input.disconnect();
    let from: Tone.ToneAudioNode = this.input;
    for (const { stage } of this.stages.values()) {
      stage.output.disconnect();
      from.connect(stage.input);
      from = stage.output;
    }
    from.connect(this.output);
  }

  ready(): Promise<void> {
    return Promise.all([...this.stages.values()].map(({ stage }) => (stage instanceof BoxStage ? stage.chain.ready() : undefined))).then(() => undefined);
  }

  /** Every region neutral (song start, every loop). */
  reset(time: number): void {
    this.stages.forEach(({ stage }) => stage.reset(time));
  }

  /** Schedules one region from `t` (audio time); `spb` = seconds per beat. */
  apply(r: EffectRegion, t: number, spb: number): void {
    const st = this.stages.get(r.id);
    if (!st || st.kind !== stageKind(r)) return;
    if (st.stage instanceof BoxStage) st.stage.apply(r, t, spb);
    else st.stage.apply(r, t, spb);
  }

  dispose(): void {
    this.stages.forEach(({ stage }) => stage.dispose());
    this.input.dispose();
    this.output.dispose();
  }
}
