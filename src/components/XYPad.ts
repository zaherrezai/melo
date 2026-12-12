import { h, svg } from './dom';
import type { XY } from '../audio/palette';

export interface XYPadProps {
  title: string;
  axes: string; // e.g. "Sudden ↔ Soft · Short ↔ Long"
  corners: [string, string, string, string]; // top-left, top-right, bottom-left, bottom-right
  value: XY;
  onInput: (v: XY) => void; // while dragging
  onChange: (v: XY) => void; // when let go
}

const SIZE = 100; // viewBox units
const STEP = 0.05;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * A square you drag a dot in. x grows to the right, y grows upward; the middle is "unchanged".
 * Corners are labelled with mouth sounds so you know what each corner does before you touch it.
 * Double-click (or Home) puts the dot back in the middle. Always left-to-right.
 */
export function XYPad(p: XYPadProps): { el: HTMLElement; set(v: XY): void } {
  let v = { ...p.value };
  const dot = svg('circle', { class: 'pad__dot', r: 6 });
  const lineX = svg('line', { class: 'pad__guide', y1: 0, y2: SIZE });
  const lineY = svg('line', { class: 'pad__guide', x1: 0, x2: SIZE });
  const corner = (text: string, x: number, y: number, anchor: string) => {
    const el = svg('text', { class: 'pad__corner', x, y, 'text-anchor': anchor });
    el.textContent = text;
    return el;
  };
  const area = svg('svg', { class: 'pad__area', viewBox: `0 0 ${SIZE} ${SIZE}`, tabindex: 0, role: 'slider', 'aria-label': p.title });
  area.append(
    svg('line', { class: 'pad__center', x1: SIZE / 2, x2: SIZE / 2, y1: 0, y2: SIZE }),
    svg('line', { class: 'pad__center', y1: SIZE / 2, y2: SIZE / 2, x1: 0, x2: SIZE }),
    corner(p.corners[0], 4, 11, 'start'),
    corner(p.corners[1], SIZE - 4, 11, 'end'),
    corner(p.corners[2], 4, SIZE - 5, 'start'),
    corner(p.corners[3], SIZE - 4, SIZE - 5, 'end'),
    lineX,
    lineY,
    dot,
  );

  function paint() {
    const cx = v.x * SIZE;
    const cy = (1 - v.y) * SIZE;
    dot.setAttribute('cx', String(cx));
    dot.setAttribute('cy', String(cy));
    lineX.setAttribute('x1', String(cx));
    lineX.setAttribute('x2', String(cx));
    lineY.setAttribute('y1', String(cy));
    lineY.setAttribute('y2', String(cy));
    area.setAttribute('aria-valuetext', `${Math.round(v.x * 100)}, ${Math.round(v.y * 100)}`);
    area.classList.toggle('is-centered', Math.abs(v.x - 0.5) < 0.02 && Math.abs(v.y - 0.5) < 0.02);
  }

  const fromEvent = (e: PointerEvent): XY => {
    const r = area.getBoundingClientRect();
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01(1 - (e.clientY - r.top) / r.height) };
  };
  let dragging = false;
  area.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    area.setPointerCapture(e.pointerId);
    dragging = true;
    v = fromEvent(e);
    paint();
    p.onInput({ ...v });
  });
  area.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    v = fromEvent(e);
    paint();
    p.onInput({ ...v });
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    p.onChange({ ...v });
  };
  area.addEventListener('pointerup', end);
  area.addEventListener('pointercancel', end);
  area.addEventListener('dblclick', () => {
    v = { x: 0.5, y: 0.5 };
    paint();
    p.onChange({ ...v });
  });
  area.addEventListener('keydown', (e) => {
    const moves: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] };
    if (e.key === 'Home') v = { x: 0.5, y: 0.5 };
    else if (moves[e.key]) v = { x: clamp01(v.x + moves[e.key][0]), y: clamp01(v.y + moves[e.key][1]) };
    else return;
    e.preventDefault();
    e.stopPropagation(); // keep Studio's computer-key piano quiet
    paint();
    p.onChange({ ...v });
  });
  paint();

  const el = h('div', { class: 'pad', dir: 'ltr' }, h('div', { class: 'pad__title' }, p.title), area, h('div', { class: 'pad__axes', dir: 'auto' }, p.axes));
  return {
    el,
    set: (nv) => {
      v = { ...nv };
      paint();
    },
  };
}
