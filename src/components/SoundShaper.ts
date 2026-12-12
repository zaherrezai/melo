import { h } from './dom';
import { PaletteControls } from './PaletteControls';
import { PluginSlots } from './PluginSlots';
import { EffectColumns, ParamColumns, type ParamColumn } from './EffectColumns';
import { t } from '../i18n';
import type { TextKey } from '../i18n';
import type { Effects } from '../models';
import type { PluginSlot } from '../audio/plugins/types';

export interface SoundShaperProps {
  effects: Effects;
  /** Extra effect slots (omit to hide them). */
  plugins?: PluginSlot[];
  pluginsTitle?: TextKey;
  /** structural = slots added/removed (needs a re-render); otherwise a value moved. */
  onChange: (structural: boolean) => void;
  top?: (HTMLElement | null)[]; // above the pads (e.g. "Listen to")
  buttons?: HTMLElement[]; // next to "Back to the middle"
  hint?: string;
  /** Drum kits: the Shape pad's exact settings (attack, decay…) do not apply, so its "More" is hidden. */
  drums?: boolean;
  /** The sound's own "Synth" settings (Studio only: they belong to the clip's sound). */
  synth?: { cols: ParamColumn[]; get: (id: string) => number; set: (id: string, v: number | undefined) => void; onChange: (live: boolean) => void };
}

/**
 * One compact panel body for "how it sounds": the three palette pads on one side,
 * the effects (sliders, Advanced, extra effects) on the other. Used for the Studio clip,
 * an Arrange row and an Arrange clip, each with its own Effects object.
 */
export function SoundShaper(p: SoundShaperProps): HTMLElement {
  const changed = () => p.onChange(false);
  return h(
    'div',
    { class: 'shaper' },
    h('div', { class: 'shaper__palette' }, ...(p.top ?? []), PaletteControls(p.effects, changed, p.buttons ?? [], p.drums)),
    h(
      'div',
      { class: 'shaper__fx', title: p.hint ?? '' },
      p.hint ? h('p', { class: 'hint' }, p.hint) : null,
      EffectColumns(p.effects, (live) => (live ? changed() : changed())),
      p.synth && p.synth.cols.some((c) => c.params.length)
        ? h('div', { class: 'shaper__synth' }, h('div', { class: 'shaper__subtitle' }, t('synth.title')), ParamColumns(p.synth.cols, p.synth.get, p.synth.set, p.synth.onChange))
        : null,
      p.plugins ? PluginSlots(p.plugins, (structural) => p.onChange(structural), p.pluginsTitle) : null,
    ),
  );
}
