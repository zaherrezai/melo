import { h } from './dom';
import { PaletteControls } from './PaletteControls';
import { PluginSlots } from './PluginSlots';
import { effectSliders } from './EffectSliders';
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
    h('div', { class: 'shaper__palette' }, ...(p.top ?? []), PaletteControls(p.effects, changed, p.buttons ?? [])),
    h(
      'div',
      { class: 'shaper__fx', title: p.hint ?? '' },
      p.hint ? h('p', { class: 'hint' }, p.hint) : null,
      ...effectSliders(p.effects, changed),
      p.plugins ? PluginSlots(p.plugins, (structural) => p.onChange(structural), p.pluginsTitle) : null,
    ),
  );
}
