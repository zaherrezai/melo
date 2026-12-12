import type { PluginSlot } from '../audio/plugins/types';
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
  | 'echoThrow'
  | 'distort'
  | 'crush'
  | 'effect'; // an ordinary effect (Room, Echo, Crunch…) that is on only inside the box: see EffectRegion.plugin

export const REGION_TYPES: RegionType[] = ['slideUp', 'slideDown', 'tapeStop', 'filterClose', 'filterOpen', 'radio', 'fadeIn', 'fadeOut', 'stutter', 'gate', 'pan', 'echoThrow', 'distort', 'crush'];

export interface EffectRegion {
  id: string;
  type: RegionType;
  start: number; // beats from the start of the song
  length: number; // beats
  amount: number; // 0..1, how strong
  /** type 'effect': the effect and its settings (a plugin slot, like a row's extra effects). */
  plugin?: PluginSlot;
}

/** Effect boxes are their own stages in the sound (one per box); time effects share layers of RegionFx. */
export const isEffectBox = (r: EffectRegion) => r.type === 'effect';

/**
 * Overlapping regions on one row go on separate layers (first free layer, in start order), so they
 * stack: each layer is its own effect chain in series, and the strip shows them one above the other.
 */
export function regionLayers(regions: EffectRegion[]): { layer: Map<string, number>; count: number } {
  const ends: number[] = [];
  const layer = new Map<string, number>();
  for (const r of [...regions].sort((a, b) => a.start - b.start)) {
    let i = ends.findIndex((end) => end <= r.start + 1e-6);
    if (i < 0) i = ends.push(0) - 1;
    ends[i] = r.start + r.length;
    layer.set(r.id, i);
  }
  return { layer, count: ends.length };
}
