import type { Note } from './Note';
import type { Effects } from './Effects';
import type { PluginSlot } from '../audio/plugins/types';

/** The shared notes of a clip ("بسته"), produced in the Studio tab. */
export interface Pattern {
  id: string;
  name: string;
  notes: Note[];
  bars: number; // length in 4/4 bars
  presetId: string; // instrument sound
  soundParams?: Record<string, number>; // the sound's own "Advanced" settings (attack, release, ...)
  effects: Effects; // the sound chosen in Studio; becomes the row sound when dropped on an empty row
  plugins?: PluginSlot[]; // extra effects chosen in Studio; they play with every clip of this pattern
}
