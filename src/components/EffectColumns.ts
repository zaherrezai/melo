import { h } from './dom';
import { MoreToggle, VSlider } from './VSlider';
import { format } from './AdvancedPanel';
import { t, type TextKey } from '../i18n';
import { EFFECT_KEYS, type EffectKey, type Effects } from '../models';
import { ECHO, GRIT, SPACE, TONE } from '../audio/plugins/builtin';
import { resolveEffectParams } from '../audio/effects';
import { fromUnit, toUnit, type MeloPlugin, type PluginParam } from '../audio/plugins/types';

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

export interface ParamColumn {
  key: string; // used for the remembered "More" state and the locale name synth.<key>
  params: PluginParam[]; // first = the column's main slider, the rest open with "More"
}

const fmt = (p: PluginParam, v: number) =>
  p.unit === 'cents' ? `${Math.round(v)} ct`
  : p.unit === 'oct' ? (Math.round(v) === 0 ? t('synth.off') : `${v > 0 ? '+' : ''}${Math.round(v)} oct`)
  : p.unit === '%' && p.min < 0 ? `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`
  : p.step === 1 && !p.unit ? String(Math.round(v))
  : format(v, p.unit);

const SHORT: Record<string, string> = { unisonDetune: 'Detune', spread: 'Spread', layerMix: 'Mix', filterEnvTime: 'Time', subOctave: 'Octave', lowBoost: 'Low boost' };

/** Upright columns for any settings (the sound's own "Synth" settings use this). */
export function ParamColumns(cols: ParamColumn[], get: (id: string) => number, set: (id: string, v: number | undefined) => void, onChange: (live: boolean) => void): HTMLElement {
  const el = cols
    .filter((c) => c.params.length)
    .map((c) => {
      const sliders = c.params.map((param, i) =>
        VSlider({
          label: i === 0 ? t(`synth.${c.key}` as TextKey) : (SHORT[param.id] ?? param.name),
          size: i === 0 ? 'main' : 'mini',
          title: `${param.name} — ${t(`synth.${param.id}.hint` as TextKey)}`,
          value: toUnit(param, get(param.id)),
          text: fmt(param, get(param.id)),
          onInput: (u) => {
            const v = fromUnit(param, u);
            set(param.id, v);
            onChange(true);
            return fmt(param, v);
          },
          onChange: () => onChange(false),
          onReset: () => {
            set(param.id, undefined);
            return { value: toUnit(param, get(param.id)), text: fmt(param, get(param.id)) };
          },
        }),
      );
      const mini = h('div', { class: 'mini-sliders' }, sliders.slice(1).map((s) => s.el));
      const col = h('div', { class: 'fxcol' });
      col.append(h('div', { class: 'fxcol__word' }, t(`synth.${c.key}.word` as TextKey)), h('div', { class: 'fxcol__body' }, sliders[0].el, sliders.length > 1 ? mini : null));
      if (sliders.length > 1) col.append(MoreToggle(`synth.${c.key}`, mini, col, { more: t('more.more'), less: t('more.less') }));
      return col;
    });
  return h('div', { class: 'fxcols' }, el);
}
