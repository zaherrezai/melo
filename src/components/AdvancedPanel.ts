import { h } from './dom';
import { Button } from './Button';
import { t, type TextKey } from '../i18n';
import type { MeloPlugin } from '../audio/plugins/types';
import { fromUnit, toUnit } from '../audio/plugins/types';

export interface AdvancedSection {
  /** A plugin, or anything shaped like one (the sound's own settings use this too). */
  plugin: Pick<MeloPlugin, 'id' | 'name' | 'techName' | 'params'>;
  get: (paramId: string) => number;
  set: (paramId: string, value: number) => void;
}

const openPanels = new Set<string>();

export function format(v: number, unit?: string): string {
  if (unit === '%') return `${Math.round(v * 100)}%`;
  if (unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${v < 10 ? v.toFixed(2) : Math.round(v)} Hz`;
  if (unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (unit === 'dB') return `${v.toFixed(1)} dB`;
  return v < 10 ? v.toFixed(2) : String(Math.round(v));
}

/**
 * Closed by default. Shows the real settings with their technical names, a one-line hint each,
 * and a reset, for people who want to learn the details. Returns the element and a refresh().
 */
export function AdvancedPanel(sections: AdvancedSection[], onReset: () => void): { el: HTMLElement; refresh: () => void } {
  const refreshers: (() => void)[] = [];
  const body = h('div', { class: 'advanced__body' });
  for (const s of sections) {
    const group = h('div', { class: 'advanced__group' }, h('div', { class: 'advanced__title' }, h('span', {}, t(`plugin.${s.plugin.name}` as TextKey)), h('span', { class: 'advanced__tech' }, s.plugin.techName)));
    for (const p of s.plugin.params) {
      const input = h('input', { type: 'range', class: 'macro__input', min: 0, max: 1, step: 0.001, 'aria-label': p.name });
      const valueEl = h('span', { class: 'macro__value' });
      const paint = () => {
        const v = s.get(p.id);
        input.value = String(toUnit(p, v));
        input.style.setProperty('--fill', `${Number(input.value) * 100}%`);
        valueEl.textContent = format(v, p.unit);
      };
      input.addEventListener('input', () => {
        const v = fromUnit(p, Number(input.value));
        s.set(p.id, v);
        input.style.setProperty('--fill', `${Number(input.value) * 100}%`);
        valueEl.textContent = format(v, p.unit);
      });
      paint();
      refreshers.push(paint);
      group.append(
        h(
          'div',
          { class: 'advanced__param' },
          h('div', { class: 'macro__label' }, h('span', { dir: 'ltr' }, p.name), valueEl),
          input,
          h('p', { class: 'advanced__hint' }, t(`param.${s.plugin.name}.${p.id}` as TextKey)),
        ),
      );
    }
    body.append(group);
  }
  body.append(
    Button({
      label: t('advanced.reset'),
      icon: 'undo',
      variant: 'subtle',
      onClick: () => {
        onReset();
        refreshers.forEach((r) => r());
      },
    }),
  );
  // Remember which panels were open, so they stay open when the page redraws.
  const key = sections.map((s) => s.plugin.id).join('|');
  const el = h('details', { class: 'advanced', open: openPanels.has(key) }, h('summary', { class: 'advanced__summary' }, t('advanced.title')), body);
  el.addEventListener('toggle', () => (el.open ? openPanels.add(key) : openPanels.delete(key)));
  return { el, refresh: () => refreshers.forEach((r) => r()) };
}
