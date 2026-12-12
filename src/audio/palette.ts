/**
 * Sound Palette: one controller that changes the character of any sound (synth, recording or the user's voice).
 * Three XY pads, every value 0..1, and the middle (0.5, 0.5) = the chosen sound unchanged.
 * Moving away from the middle changes the sound relative to itself (up to about 32× either way).
 * Grit and Space are the existing effect sliders.
 *
 *   shape:  x sudden start ↔ soft start (attack)      y short ↔ long (decay, sustain, release)
 *   colour: x smooth ↔ buzzy (soften / saturate)       y dark ↔ bright (low-pass, high shelf)
 *   move:   x slow ↔ fast wobble (0.5–12 Hz)           y still ↔ lots (vibrato depth)
 */
export interface XY {
  x: number;
  y: number;
}
export interface SoundPalette {
  shape: XY;
  colour: XY;
  move: XY;
  /**
   * "More" under each pad: exact values that replace what the pad position gives (missing = from the pad).
   * attack/decay/release in seconds, sustain 0..1, brightDb (high shelf), smoothHz (low-pass), buzz 0..1,
   * vibratoHz, vibratoDepth 0..1.
   */
  fine?: Partial<Record<FineId, number>>;
}

export type FineId = 'attack' | 'decay' | 'sustain' | 'release' | 'brightDb' | 'smoothHz' | 'buzz' | 'vibratoHz' | 'vibratoDepth';

/** The exact settings under each pad ("More"), with their ranges. */
export const FINE_PARAMS: Record<PadId, { id: FineId; min: number; max: number; unit: 's' | '%' | 'dB' | 'Hz'; curve?: 'exp' }[]> = {
  shape: [
    { id: 'attack', min: 0.001, max: 4, unit: 's', curve: 'exp' },
    { id: 'decay', min: 0.01, max: 10, unit: 's', curve: 'exp' },
    { id: 'sustain', min: 0, max: 1, unit: '%' },
    { id: 'release', min: 0.01, max: 12, unit: 's', curve: 'exp' },
  ],
  colour: [
    { id: 'brightDb', min: -18, max: 18, unit: 'dB' },
    { id: 'smoothHz', min: 800, max: 18000, unit: 'Hz', curve: 'exp' },
    { id: 'buzz', min: 0, max: 1, unit: '%' },
  ],
  move: [
    { id: 'vibratoHz', min: 0.3, max: 14, unit: 'Hz', curve: 'exp' },
    { id: 'vibratoDepth', min: 0, max: 0.6, unit: '%' },
  ],
};

const hasFine = (p: SoundPalette | undefined) => !!p?.fine && Object.keys(p.fine).length > 0;

export const PAD_IDS = ['shape', 'colour', 'move'] as const;
export type PadId = (typeof PAD_IDS)[number];

export const centerPalette = (): SoundPalette => ({ shape: { x: 0.5, y: 0.5 }, colour: { x: 0.5, y: 0.5 }, move: { x: 0.5, y: 0.5 } });

export function isCentered(p: SoundPalette | undefined): boolean {
  return !p || (!hasFine(p) && PAD_IDS.every((k) => Math.abs(p[k].x - 0.5) < 0.02 && Math.abs(p[k].y - 0.5) < 0.02));
}

const MAX_FACTOR = 32;
/** 0 → 1/32, 0.5 → 1, 1 → 32. */
export const factor = (v: number) => Math.pow(MAX_FACTOR, (v - 0.5) * 2);
/** Distance past the middle toward 1, as 0..1 (0 below the middle). */
const above = (v: number) => Math.max(0, (v - 0.5) * 2);
const below = (v: number) => Math.max(0, (0.5 - v) * 2);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Changes a sound's own settings by the palette (attack, decay, sustain, release, brightness). */
export function paletteParams(base: (id: string) => number, p: SoundPalette | undefined): (id: string) => number {
  if (!p) return base;
  return (id) => {
    const fine = p.fine?.[id as FineId];
    if (fine !== undefined && (id === 'attack' || id === 'decay' || id === 'sustain' || id === 'release')) return fine;
    const v = base(id);
    switch (id) {
      case 'attack':
        return clamp(v * factor(p.shape.x), 0.001, 4);
      case 'decay':
        return clamp(v * factor(p.shape.y), 0.005, 10);
      case 'release':
        return clamp(v * factor(p.shape.y), 0.005, 12);
      case 'sustain':
        return p.shape.y < 0.5 ? v * (1 - below(p.shape.y)) : v + (1 - v) * above(p.shape.y) * 0.8;
      case 'brightness':
        return clamp(v * factor(p.colour.y), 250, 18000);
      default:
        return v;
    }
  };
}

/** The parts of the sound chain that the palette drives directly. */
export function paletteChain(p: SoundPalette | undefined) {
  const c = p ?? centerPalette();
  const f = c.fine ?? {};
  return {
    /** Extra high frequencies for "bright" (dB on a high shelf; below 0 = darker). */
    shelfDb: f.brightDb ?? above(c.colour.y) * 12,
    /** "Smooth": a soft low-pass that removes harmonics (Hz); 18000 = off. */
    smoothHz: f.smoothHz ?? clamp(18000 / Math.pow(12, below(c.colour.x)), 1500, 18000),
    /** "Buzzy": gentle saturation, 0..1. */
    buzz: f.buzz ?? above(c.colour.x),
    vibratoHz: f.vibratoHz ?? 0.5 * Math.pow(24, c.move.x),
    vibratoDepth: f.vibratoDepth ?? above(c.move.y) * 0.35,
  };
}

/** A short plain sentence that says what was made, e.g. "Starts suddenly, very short, bright and buzzy, no wobble." */
export function describePalette(p: SoundPalette | undefined, say: (key: string) => string): string {
  if (isCentered(p)) return say('palette.desc.asIs');
  const c = p!;
  const parts: string[] = [];
  const level = (v: number, low: string, high: string) => (v < 0.2 ? `very.${low}` : v < 0.42 ? low : v > 0.8 ? `very.${high}` : v > 0.58 ? high : null);
  const start = c.shape.x < 0.42 ? 'sudden' : c.shape.x > 0.58 ? 'soft' : null;
  if (start) parts.push(say(`palette.desc.${start}`));
  const len = level(c.shape.y, 'short', 'long');
  if (len) parts.push(say(`palette.desc.${len}`));
  const colour = [level(c.colour.y, 'dark', 'bright'), level(c.colour.x, 'smooth', 'buzzy')].filter(Boolean).map((k) => say(`palette.desc.${k}`));
  if (colour.length) parts.push(colour.join(say('palette.desc.and')));
  const depth = above(c.move.y);
  if (depth < 0.05) parts.push(say('palette.desc.noWobble'));
  else parts.push(say(c.move.x < 0.35 ? 'palette.desc.slowWobble' : c.move.x > 0.65 ? 'palette.desc.fastWobble' : 'palette.desc.wobble'));
  const text = parts.join(say('palette.desc.sep'));
  return text.charAt(0).toUpperCase() + text.slice(1) + say('palette.desc.end');
}

// ---------- ready-made palettes ("presets are only numbers of this palette") ----------

export interface PalettePreset {
  id: string;
  name?: string; // the user's own presets carry a name; built-ins use locales (palette.preset.<id>)
  palette: SoundPalette;
}

const pal = (sx: number, sy: number, cx: number, cy: number, mx: number, my: number): SoundPalette => ({
  shape: { x: sx, y: sy },
  colour: { x: cx, y: cy },
  move: { x: mx, y: my },
});

export const PALETTE_PRESETS: PalettePreset[] = [
  { id: 'pluck', palette: pal(0.15, 0.25, 0.5, 0.65, 0.5, 0.5) },
  { id: 'pianoLike', palette: pal(0.2, 0.6, 0.45, 0.45, 0.5, 0.5) },
  { id: 'deepBass', palette: pal(0.4, 0.5, 0.35, 0.22, 0.5, 0.5) },
  { id: 'softPad', palette: pal(0.85, 0.85, 0.3, 0.45, 0.25, 0.62) },
  { id: 'whistle', palette: pal(0.6, 0.6, 0.15, 0.75, 0.7, 0.62) },
  { id: 'roughLead', palette: pal(0.25, 0.55, 0.9, 0.7, 0.5, 0.5) },
];

const USER_KEY = 'melo.palettes.v1';
export function userPalettes(): PalettePreset[] {
  try {
    const list = JSON.parse(localStorage.getItem(USER_KEY) ?? '[]') as PalettePreset[];
    return Array.isArray(list) ? list.filter((p) => p && p.palette && typeof p.name === 'string') : [];
  } catch {
    return [];
  }
}
export function saveUserPalette(name: string, palette: SoundPalette): PalettePreset {
  const preset: PalettePreset = { id: `u${Date.now().toString(36)}`, name, palette: structuredClone(palette) };
  localStorage.setItem(USER_KEY, JSON.stringify([...userPalettes(), preset]));
  return preset;
}
export function deleteUserPalette(id: string): void {
  localStorage.setItem(USER_KEY, JSON.stringify(userPalettes().filter((p) => p.id !== id)));
}
export function samePalette(a: SoundPalette | undefined, b: SoundPalette): boolean {
  const x = a ?? centerPalette();
  return PAD_IDS.every((k) => Math.abs(x[k].x - b[k].x) < 0.01 && Math.abs(x[k].y - b[k].y) < 0.01);
}
