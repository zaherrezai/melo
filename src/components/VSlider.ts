import { h } from './dom';

export interface VSliderProps {
  label: string;
  /** Position 0..1 (bottom..top). */
  value: number;
  /** Text under the label, e.g. "42%" or "auto". */
  text: string;
  /** main = the effect's own level; mini = a "More" setting. */
  size?: 'main' | 'mini';
  title?: string;
  /** While dragging; returns the new text. */
  onInput: (u: number) => string;
  /** When let go (undo step). */
  onChange?: () => void;
  /** Double-click: back to automatic / default; returns the new position and text. */
  onReset?: () => { value: number; text: string };
}

/** A small upright slider with its name and value on top (as in the user's "Sound Studio" design). */
export function VSlider(p: VSliderProps): { el: HTMLElement; set(value: number, text: string): void } {
  const out = h('output', { class: 'vs__value' }, p.text);
  const input = h('input', { type: 'range', class: 'vs__input', min: 0, max: 1, step: 0.001, value: String(p.value), 'aria-label': p.label }) as HTMLInputElement;
  const fill = () => input.style.setProperty('--fill', `${Number(input.value) * 100}%`);
  input.addEventListener('input', () => {
    out.textContent = p.onInput(Number(input.value));
    fill();
  });
  input.addEventListener('change', () => p.onChange?.());
  input.addEventListener('keydown', (e) => e.stopPropagation()); // keep Studio's computer-key piano quiet
  if (p.onReset)
    input.addEventListener('dblclick', () => {
      const r = p.onReset!();
      input.value = String(r.value);
      out.textContent = r.text;
      fill();
      p.onChange?.();
    });
  fill();
  const el = h(
    'div',
    { class: `vs vs--${p.size ?? 'mini'}`, title: p.title ?? p.label },
    h('div', { class: 'vs__label', dir: 'ltr' }, h('span', { class: 'vs__name' }, p.label), out),
    input,
  );
  return {
    el,
    set: (value, text) => {
      input.value = String(value);
      out.textContent = text;
      fill();
    },
  };
}

/** A "+ More / − Less" toggle that remembers its state across redraws (by key). */
const openMore = new Set<string>();
export function MoreToggle(key: string, target: HTMLElement, host: HTMLElement, labels: { more: string; less: string }): HTMLElement {
  const btn = h('button', { type: 'button', class: 'more-btn' }) as HTMLButtonElement;
  const paint = () => {
    const open = openMore.has(key);
    target.hidden = !open;
    host.classList.toggle('is-expanded', open);
    btn.textContent = open ? `− ${labels.less}` : `+ ${labels.more}`;
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => {
    if (openMore.has(key)) openMore.delete(key);
    else openMore.add(key);
    paint();
  });
  paint();
  return btn;
}
