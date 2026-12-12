import { h } from './dom';
import { MoreToggle, VSlider } from './VSlider';
import { format } from './AdvancedPanel';
import { t, type TextKey } from '../i18n';
import { EFFECT_KEYS, type EffectKey, type Effects } from '../models';
import { ECHO, GRIT, SPACE, TONE } from '../audio/plugins/builtin';
import { resolveEffectParams } from '../audio/effects';
import { fromUnit, toUnit, type MeloPlugin } from '../audio/plugins/types';

const PLUGIN: Record<EffectKey, MeloPlugin> = { tone: TONE, grit: GRIT, echo: ECHO, space: SPACE };
const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * The effects as narrow upright columns (the user's "Sound controls" design): name, one-word
 * meaning, the level slider, and "More" that opens the real settings beside it.
 */
export function EffectColumns(effects: Effects, onChange: (live: boolean) => void): HTMLElement {
  const order: EffectKey[] = ['tone', 'grit', 'echo', 'space'].filter((k) => EFFECT_KEYS.includes(k as EffectKey)) as EffectKey[];
  const cols = order.map((key) => {
    const plugin = PLUGIN[key];
    const refresh: (() => void)[] = [];
    const main = VSlider({
      label: t(`effect.${key}` as TextKey),
      size: 'main',
      title: `${t(`effect.${key}.low` as TextKey)} ↔ ${t(`effect.${key}.high` as TextKey)}`,
      value: effects[key],
      text: pct(effects[key]),
      onInput: (u) => {
        effects[key] = u;
        refresh.forEach((r) => r()); // the macro moves the real settings too
        onChange(true);
        return pct(u);
      },
      onChange: () => onChange(false),
    });
    const mini = h('div', { class: 'mini-sliders' });
    for (const param of plugin.params) {
      const k = `${plugin.name}.${param.id}`;
      const get = () => resolveEffectParams(effects)[k];
      const s = VSlider({
        label: param.name.replace(/\s*\(.*\)$/, ''),
        title: `${param.name} — ${t(`param.${plugin.name}.${param.id}` as TextKey)}`,
        value: toUnit(param, get()),
        text: format(get(), param.unit),
        onInput: (u) => {
          const v = fromUnit(param, u);
          (effects.advanced ??= {})[k] = v;
          onChange(true);
          return format(v, param.unit);
        },
        onChange: () => onChange(false),
        onReset: () => {
          if (effects.advanced) delete effects.advanced[k];
          return { value: toUnit(param, get()), text: format(get(), param.unit) };
        },
      });
      refresh.push(() => s.set(toUnit(param, get()), format(get(), param.unit)));
      mini.append(s.el);
    }
    const col = h('div', { class: 'fxcol' });
    col.append(
      h('div', { class: 'fxcol__word', title: t(`effect.${key}.high` as TextKey) }, t(`effect.${key}.high` as TextKey)),
      h('div', { class: 'fxcol__body' }, main.el, mini),
      MoreToggle(`fx.${key}`, mini, col, { more: t('more.more'), less: t('more.less') }),
    );
    return col;
  });
  return h('div', { class: 'fxcols' }, cols);
}
