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
  drumLanes?: string[]; // drums shown in the beat grid (ids from DRUM_LANES), when the user added or removed some
  /** Drum kits: each drum's own palette and effects (Studio "How it sounds" with a drum row picked), by lane id. */
  drumFx?: Record<string, Effects>;
  swing?: number; // 0..0.6: every second 16th note comes later, for a looser, swung groove
}
