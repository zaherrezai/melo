import type { Effects } from './Effects';

export type TrackKind = 'melody' | 'bass' | 'row3' | 'row4';

/** A horizontal row in the Arrange tab. */
export interface Track {
  id: string;
  name: string;
  kind: TrackKind; // decides the row color
  muted: boolean;
  effects: Effects; // row sound, inherited by clips without their own effects
}
