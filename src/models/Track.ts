import type { EffectRegion } from './Region';
import type { Effects } from './Effects';
import type { PluginSlot } from '../audio/plugins/types';

export type TrackKind = 'melody' | 'bass' | 'row3' | 'row4' | 'drums';

/** A horizontal row in the Arrange tab. */
export interface Track {
  id: string;
  name: string;
  kind: TrackKind; // decides the row color
  muted: boolean;
  solo?: boolean; // when any row is solo, only solo rows play
  effects: Effects; // row sound, inherited by clips without their own effects
  plugins?: PluginSlot[]; // extra effects for the whole row, after the clips' own sound
  volume?: number; // dB, -30..+6 (undefined = 0)
  regions?: EffectRegion[]; // effects over a stretch of time on this row
}
