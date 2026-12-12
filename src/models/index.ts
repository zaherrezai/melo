export * from './Note';
export * from './Effects';
export * from './Pattern';
export * from './Clip';
export * from './Track';
export * from './Project';
export * from './Region';

export function uid(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`;
}

export const BEATS_PER_BAR = 4;
/** Longest clip, in bars. */
export const MAX_BARS = 128; // longest clip (2 minutes of a song at fast tempos)
export const MAX_ROWS = Infinity; // rows in Arrange: no limit (the user adds as many as they want)
export const MAX_SONG_BARS = 400;
export const DEFAULT_SONG_BARS = 32;
