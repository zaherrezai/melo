import type { Effects } from './Effects';
import type { PluginSlot } from '../audio/plugins/types';

export type SlideMode = 'off' | 'in' | 'out';

export interface Slide {
  mode: SlideMode;
  length: number; // 0..1, short <-> long
}

/** A placed instance of a pattern on a track. Repeats share notes but keep their own slide and effects. */
export interface Clip {
  id: string;
  trackId: string;
  patternId: string; // the shared notes
  start: number; // bar index
  length: number; // bars
  transpose: number; // semitones (higher / lower, in steps of one octave)
  slide: Slide;
  effects?: Effects; // undefined = same as row
  plugins?: PluginSlot[]; // extra effects for this one clip (dropped on it in Arrange)
  volume?: number; // dB, -24..+6 (undefined = 0); scales how hard the notes are played
}
