/**
 * An effect over a stretch of time on an Arrange row ("effect region"): placed anywhere,
 * moved by dragging, made longer or shorter from its edges. Independent of the clips under it.
 */
export type RegionType =
  | 'slideUp'
  | 'slideDown'
  | 'tapeStop'
  | 'filterClose'
  | 'filterOpen'
  | 'radio'
  | 'fadeIn'
  | 'fadeOut'
  | 'stutter'
  | 'gate'
  | 'pan'
  | 'echoThrow';

export const REGION_TYPES: RegionType[] = ['slideUp', 'slideDown', 'tapeStop', 'filterClose', 'filterOpen', 'radio', 'fadeIn', 'fadeOut', 'stutter', 'gate', 'pan', 'echoThrow'];

export interface EffectRegion {
  id: string;
  type: RegionType;
  start: number; // beats from the start of the song
  length: number; // beats
  amount: number; // 0..1, how strong
}
