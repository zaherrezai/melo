import * as Tone from 'tone';
import presets from './presets.json';
import type { EffectKey, Effects } from '../models';
import { EFFECT_KEYS } from '../models';
import { CORE_CHAIN } from './plugins/builtin';
import type { MeloPlugin, PluginInstance } from './plugins/types';

interface MacroTarget {
  param: string; // "<core plugin name>.<param id>", e.g. "space.wet"
  from: number;
  to: number;
  curve?: 'exp';
}

const MACROS = presets.macros as Record<EffectKey, MacroTarget[]>;

function mapValue(t: MacroTarget, amount: number): number {
  const a = Math.min(1, Math.max(0, amount));
  if (t.curve === 'exp') return t.from * Math.pow(t.to / t.from, a);
  return t.from + (t.to - t.from) * a;
}

/** The real value of every core-effect setting, from the simple sliders plus any "Advanced" overrides. */
export function resolveEffectParams(effects: Effects): Record<string, number> {
  const out: Record<string, number> = {};
  for (const plugin of CORE_CHAIN) for (const p of plugin.params) out[`${plugin.name}.${p.id}`] = p.default;
  for (const key of EFFECT_KEYS) for (const t of MACROS[key]) out[t.param] = mapValue(t, effects[key]);
  return { ...out, ...(effects.advanced ?? {}) };
}

/**
 * The fixed core chain under the four simple sliders: Tone -> Grit -> Echo -> Space,
 * built from the built-in plugins. Each simple slider moves several plugin settings
 * (mapping in presets.json); "Advanced" values override single settings.
 */
export class EffectChain {
  readonly input: Tone.Gain;
  readonly output: Tone.Gain;
  private parts: { plugin: MeloPlugin; inst: PluginInstance }[];

  constructor(effects: Effects, destination: Tone.InputNode) {
    this.input = new Tone.Gain(1);
    this.output = new Tone.Gain(1);
    this.parts = CORE_CHAIN.map((plugin) => ({ plugin, inst: plugin.create() }));
    let prev: Tone.ToneAudioNode = this.input;
    for (const { inst } of this.parts) {
      prev.connect(inst.input);
      prev = inst.output;
    }
    prev.connect(this.output);
    this.output.connect(destination);
    this.apply(effects);
  }

  ready(): Promise<void> {
    return Promise.all(this.parts.map(({ inst }) => inst.ready?.())).then(() => undefined);
  }

  apply(effects: Effects): void {
    const values = resolveEffectParams(effects);
    for (const { plugin, inst } of this.parts) for (const p of plugin.params) inst.setParam(p.id, values[`${plugin.name}.${p.id}`]);
  }

  dispose(): void {
    this.parts.forEach(({ inst }) => inst.dispose());
    this.input.dispose();
    this.output.dispose();
  }
}
