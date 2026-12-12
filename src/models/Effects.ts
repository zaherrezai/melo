/** The four simple effect macros, each 0..1. */
export interface Effects {
  space: number; // reverb: small room <-> big hall
  echo: number; // delay: no echo <-> lots of echo
  grit: number; // distortion: clean <-> gritty
  tone: number; // filter: warm & low <-> bright & sharp
  /** "Advanced" values that override what the simple sliders set, keyed "space.decay", "grit.drive"… */
  advanced?: Record<string, number>;
}

export type EffectKey = 'space' | 'echo' | 'grit' | 'tone';
export const EFFECT_KEYS: EffectKey[] = ['space', 'echo', 'grit', 'tone'];

export function defaultEffects(): Effects {
  return { space: 0.2, echo: 0, grit: 0, tone: 0.8 };
}
