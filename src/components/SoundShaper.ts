import { h } from './dom';
import { paletteParts } from './PaletteControls';
import { PluginSlots } from './PluginSlots';
import { effectColumnList, paramColumnList, type ParamColumn } from './EffectColumns';
import { t } from '../i18n';
import type { TextKey } from '../i18n';
import type { Effects } from '../models';
import type { PluginSlot } from '../audio/plugins/types';

export interface ColumnSet {
  cols: ParamColumn[];
  get: (id: string) => number;
  set: (id: string, v: number | undefined) => void;
  onChange: (live: boolean) => void;
}

export interface SoundShaperProps {
  effects: Effects;
  /** Extra effect slots (omit to hide them). */
  plugins?: PluginSlot[];
  pluginsTitle?: TextKey;
  /** structural = slots added/removed (needs a re-render); otherwise a value moved. */
  onChange: (structural: boolean) => void;
  /** Small things in the top line (e.g. "Listen to" chips), before `buttons`. */
  top?: (HTMLElement | null)[];
  /** Small buttons in the top line (listen in a loop, repeat one note…), before "Back to the middle". */
  buttons?: HTMLElement[];
  hint?: string;
  /** Drum row: the Shape card's "More" shows these sliders (the drum's length…). */
  drums?: boolean;
  shapeMore?: HTMLElement[];
  /** Columns shown first in the row of cards (a drum's own volume, pitch…). */
  lead?: ColumnSet;
  /** The sound's own "Synth" settings (Studio only: they belong to the clip's sound). */
  synth?: ColumnSet;
}

/**
 * One compact panel body for "how it sounds":
 *   top line:  listen chips + small buttons + "Back to the middle"
 *   one row of equal-height cards: [lead columns] Shape · Colour · Movement · Tone · Grit · Echo · Space
 *   the sentence, then Synth and Extra effects side by side.
 * The cards wrap to a new line instead of scrolling sideways, also when "More" is open.
 * Used for the Studio clip, an Arrange row and an Arrange clip, each with its own Effects object.
 */
export function SoundShaper(p: SoundShaperProps): HTMLElement {
  const changed = () => p.onChange(false);
  const palette = paletteParts(p.effects, changed, { drums: p.drums, shapeMore: p.shapeMore });
  const cards = [
    ...(p.lead ? paramColumnList(p.lead.cols, p.lead.get, p.lead.set, p.lead.onChange) : []),
    ...palette.pads,
    ...effectColumnList(p.effects, changed),
  ];
  const synthCols = p.synth && p.synth.cols.some((c) => c.params.length) ? paramColumnList(p.synth.cols, p.synth.get, p.synth.set, p.synth.onChange) : [];
  return h(
    'div',
    { class: 'shaper shaper--row' },
    h('div', { class: 'shaper__bar' }, ...(p.top ?? []), ...(p.buttons ?? []), palette.reset),
    h('div', { class: 'shaper__cards', title: p.hint ?? '' }, cards),
    palette.desc,
    synthCols.length || p.plugins
      ? h(
          'div',
          { class: 'shaper__more' },
          synthCols.length ? h('div', { class: 'shaper__synth' }, h('div', { class: 'shaper__subtitle' }, t('synth.title')), h('div', { class: 'shaper__cards' }, synthCols)) : null,
          p.plugins ? PluginSlots(p.plugins, (structural) => p.onChange(structural), p.pluginsTitle) : null,
        )
      : null,
  );
}
