import { MacroSlider } from './MacroSlider';
import { AdvancedPanel } from './AdvancedPanel';
import { t, type TextKey } from '../i18n';
import { EFFECT_KEYS, type Effects } from '../models';
import { ECHO, GRIT, SPACE, TONE } from '../audio/plugins/builtin';
import { resolveEffectParams } from '../audio/effects';

/** The four effect sliders plus their closed "Advanced" panel. Shared by Studio, row settings and clip settings. */
export function effectSliders(effects: Effects, onChange: () => void, disabled = false): HTMLElement[] {
  const adv = AdvancedPanel(
    [SPACE, ECHO, GRIT, TONE].map((plugin) => ({
      plugin,
      get: (id: string) => resolveEffectParams(effects)[`${plugin.name}.${id}`],
      set: (id: string, v: number) => {
        (effects.advanced ??= {})[`${plugin.name}.${id}`] = v;
        onChange();
      },
    })),
    () => {
      delete effects.advanced;
      onChange();
    },
  );
  const sliders = EFFECT_KEYS.map((key) =>
    MacroSlider({
      label: t(`effect.${key}` as TextKey),
      low: t(`effect.${key}.low` as TextKey),
      high: t(`effect.${key}.high` as TextKey),
      value: effects[key],
      disabled,
      onInput: (v) => {
        effects[key] = v;
        adv.refresh();
        onChange();
      },
    }),
  );
  return [...sliders, adv.el];
}
