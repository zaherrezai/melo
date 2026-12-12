/** The four simple effect macros, each 0..1. */
export interface Effects {
  space: number; // reverb: small room <-> big hall
  echo: number; // delay: no echo <-> lots of echo
  grit: number; // distortion: clean <-> gritty
  tone: number; // filter: warm & low <-> bright & sharp
}

export const EFFECT_KEYS: (keyof Effects)[] = ['space', 'echo', 'grit', 'tone'];

export function defaultEffects(): Effects {
  return { space: 0.2, echo: 0, grit: 0, tone: 0.8 };
}
