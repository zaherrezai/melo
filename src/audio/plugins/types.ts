import type * as Tone from 'tone';

/**
 * Melo plugin system.
 *
 * A plugin is a sound processor (effect) or sound source (instrument) that the engine
 * places in a slot of the signal chain. Built-in plugins, our own custom plugins and,
 * later, Web Audio Modules (WAM 2.0) all go through this one interface.
 */

export type PluginKind = 'effect' | 'instrument';
export type PluginSource = 'builtin' | 'custom' | 'wam';

export interface PluginParam {
  id: string; // stable key, e.g. "drive"
  name: string; // real technical name shown in "Advanced", e.g. "Drive"
  min: number;
  max: number;
  default: number;
  step?: number;
  unit?: string; // "s", "Hz", "dB", "%"…
  curve?: 'exp'; // slider moves exponentially (frequencies, times)
}

/** One running copy of a plugin inside an audio graph. */
export interface PluginInstance {
  input: Tone.InputNode; // audio goes in here
  output: Tone.ToneAudioNode; // and comes out here
  setParam(id: string, value: number): void;
  ready?(): Promise<void>; // resolves when it can make sound (e.g. reverb impulse, WAM loading)
  dispose(): void;
}

export interface MeloPlugin {
  id: string; // unique, e.g. "melo.space" or "wam:com.example.fuzz"
  kind: PluginKind;
  source: PluginSource;
  name: string; // display name key in locales ("plugin.<name>") for built-ins, or a plain name for others
  techName: string; // what professionals call it, shown in "Advanced" (e.g. "Reverb")
  icon?: string;
  params: PluginParam[];
  /** The one simple slider shown without "Advanced": which param it moves and its two plain words. */
  simple?: { param: string; low: string; high: string };
  /** The two params moved by the effect's square (XY pad): x left→right, y bottom→top. */
  xy?: { x: string; y: string };
  /** Called in whatever audio context is current (live or offline rendering). Must be synchronous: wrap async loading inside. */
  create(): PluginInstance;
}

/** A plugin placed in a slot, as saved in the project. */
export interface PluginSlot {
  id: string; // this slot's own id
  pluginId: string;
  params: Record<string, number>; // only values that differ from the plugin's defaults
  bypass?: boolean;
}

export function paramValue(plugin: MeloPlugin, slot: Pick<PluginSlot, 'params'>, id: string): number {
  const p = plugin.params.find((x) => x.id === id);
  return slot.params[id] ?? p?.default ?? 0;
}

/** 0..1 slider position <-> real value (exponential for frequencies and times). */
export function fromUnit(p: PluginParam, u: number): number {
  const v = p.curve === 'exp' ? p.min * Math.pow(p.max / p.min, u) : p.min + (p.max - p.min) * u;
  return p.step ? Math.round(v / p.step) * p.step : v;
}
export function toUnit(p: PluginParam, v: number): number {
  const u = p.curve === 'exp' ? Math.log(v / p.min) / Math.log(p.max / p.min) : (v - p.min) / (p.max - p.min);
  return Math.min(1, Math.max(0, u));
}
