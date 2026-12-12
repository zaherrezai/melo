import type { Note } from './Note';
import type { Effects } from './Effects';

/** The shared notes of a clip ("بسته"), produced in the Studio tab. */
export interface Pattern {
  id: string;
  name: string;
  notes: Note[];
  bars: number; // length in 4/4 bars
  presetId: string; // instrument sound
  effects: Effects; // the sound chosen in Studio; becomes the row sound when dropped on an empty row
}
