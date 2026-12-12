import { getSound, soundParamsFor, type SoundCategory } from './instruments';

/**
 * Ready-made "styles" of a sound: a named set of Advanced values (attack, release, brightness...).
 * Built-in styles apply to every sound (or to a category); sound packs can add styles for their own sounds.
 * Choosing a style writes its values into Pattern.soundParams, which the Advanced panel then shows.
 */
export interface SoundPreset {
  id: string;
  params: Record<string, number>;
  categories?: SoundCategory[]; // only for sounds of these categories
  soundId?: string; // only for this sound
  name?: { en: string; fa?: string }; // pack styles carry their own names; built-ins use locales (soundPreset.<id>)
  packId?: string;
}

const BUILTIN: SoundPreset[] = [
  { id: 'natural', params: {} },
  { id: 'soft', params: { attack: 0.06, brightness: 2800, volume: -3 } },
  { id: 'bright', params: { attack: 0.002, brightness: 18000, volume: 1 } },
  { id: 'dark', params: { brightness: 1100 } },
  { id: 'short', params: { decay: 0.12, sustain: 0.05, release: 0.08 } },
  { id: 'long', params: { sustain: 0.85, release: 3 } },
  { id: 'punchy', categories: ['bass'], params: { attack: 0.001, decay: 0.18, sustain: 0.25, release: 0.08, brightness: 2600, volume: 2 } },
  { id: 'felt', categories: ['keys'], params: { attack: 0.015, brightness: 1600, release: 1.6, volume: -1 } },
  { id: 'muted', categories: ['guitar'], params: { release: 0.07, decay: 0.1, sustain: 0, brightness: 2200 } },
  { id: 'swell', categories: ['synth', 'strings', 'winds'], params: { attack: 0.7, sustain: 0.9, release: 2.5 } },
];

const extra: SoundPreset[] = [];

export function registerSoundPreset(p: SoundPreset): void {
  const i = extra.findIndex((e) => e.id === p.id);
  if (i >= 0) extra[i] = p;
  else extra.push(p);
}

export function unregisterPackPresets(packId: string): void {
  for (let i = extra.length - 1; i >= 0; i--) if (extra[i].packId === packId) extra.splice(i, 1);
}

/** The styles that fit a sound, with values limited to the settings that sound supports. */
export function presetsFor(soundId: string): SoundPreset[] {
  const sound = getSound(soundId);
  const supported = new Set(soundParamsFor(sound).map((p) => p.id));
  return [...BUILTIN, ...extra]
    .filter((p) => (!p.soundId || p.soundId === sound.id) && (!p.categories || p.categories.includes(sound.category)))
    .map((p) => ({ ...p, params: Object.fromEntries(Object.entries(p.params).filter(([k]) => supported.has(k))) }))
    // Drop styles that change nothing for this sound (e.g. "Short" on a pluck), except "natural".
    .filter((p) => p.id === 'natural' || Object.keys(p.params).length > 0);
}

/** True when the user's settings are exactly this style. */
export function isPresetActive(p: SoundPreset, user: Record<string, number> | undefined): boolean {
  const u = user ?? {};
  const keys = new Set([...Object.keys(u), ...Object.keys(p.params)]);
  for (const k of keys) if (u[k] === undefined || p.params[k] === undefined || Math.abs(u[k] - p.params[k]) > 1e-6) return false;
  return true;
}
