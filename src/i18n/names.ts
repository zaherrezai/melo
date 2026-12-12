import { getLang, t, type TextKey } from './index';
import type { SoundDef, SoundCategory } from '../audio/instruments';
import type { SoundPreset } from '../audio/soundPresets';

/** Display name of a sound: pack sounds carry their own names, built-ins use locales. */
export function soundName(s: SoundDef): string {
  if (s.name) return (getLang() === 'fa' ? s.name.fa : undefined) ?? s.name.en;
  return t(`preset.${s.id}` as TextKey);
}

export function categoryName(c: SoundCategory | 'all'): string {
  return t(`category.${c}` as TextKey);
}

export function soundPresetName(p: SoundPreset): string {
  if (p.name) return (getLang() === 'fa' ? p.name.fa : undefined) ?? p.name.en;
  return t(`soundPreset.${p.id}` as TextKey);
}

export function localName(n: { en: string; fa?: string }): string {
  return (getLang() === 'fa' ? n.fa : undefined) ?? n.en;
}
