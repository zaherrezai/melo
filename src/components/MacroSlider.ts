import { h } from './dom';

export interface MacroSliderProps {
  label: string;
  low: string; // word on the "0" side, e.g. "Small room"
  high: string; // word on the "1" side, e.g. "Big hall"
  value: number; // 0..1
  onInput: (v: number) => void;
  onChange?: (v: number) => void;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
  showValue?: boolean;
}

/** One slider with two plain words on its sides; behind the scenes it moves several settings. */
export function MacroSlider(p: MacroSliderProps): HTMLElement {
  const min = p.min ?? 0;
  const max = p.max ?? 1;
  const input = h('input', {
    type: 'range',
    class: 'macro__input',
    min,
    max,
    step: p.step ?? 0.01,
    value: p.value,
    'aria-label': p.label,
    disabled: p.disabled,
  });
  const valueEl = p.showValue ? h('span', { class: 'macro__value' }, String(Math.round(p.value))) : null;
  const paint = () => input.style.setProperty('--fill', `${((Number(input.value) - min) / (max - min)) * 100}%`);
  paint();
  input.addEventListener('input', () => {
    paint();
    if (valueEl) valueEl.textContent = String(Math.round(Number(input.value)));
    p.onInput(Number(input.value));
  });
  input.addEventListener('change', () => p.onChange?.(Number(input.value)));
  return h(
    'div',
    { class: `macro${p.disabled ? ' is-disabled' : ''}`, title: p.low && p.high ? `${p.low} ↔ ${p.high}` : undefined },
    h('div', { class: 'macro__label' }, h('span', {}, p.label), valueEl),
    h('div', { class: 'macro__row' }, h('span', { class: 'macro__word' }, p.low), input, h('span', { class: 'macro__word' }, p.high)),
  );
}
