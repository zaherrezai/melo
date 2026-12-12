import { h, svg, token } from '../../components/dom';

const BLACK = new Set([1, 3, 6, 8, 10]);
export const isBlack = (midi: number) => BLACK.has(((midi % 12) + 12) % 12);

export interface PianoKeyboardProps {
  low: number; // lowest MIDI note
  high: number; // highest MIDI note
  onDown: (midi: number) => void;
  onUp: (midi: number) => void;
}

export interface PianoKeyboardHandle {
  el: HTMLElement;
  setActive(notes: Set<number>): void;
}

/**
 * Vertical piano: one key per row of the piano roll, high notes on top, so every key
 * lines up with its row. Black keys are shorter and drawn over the white ones.
 * The active note turns the accent color.
 */
export function PianoKeyboard(p: PianoKeyboardProps): PianoKeyboardHandle {
  const rowH = token('--roll-row-height');
  const width = token('--roll-gutter-width');
  const blackW = Math.round(width * 0.6);
  const rows = p.high - p.low + 1;
  const height = rows * rowH;
  const yOf = (m: number) => (p.high - m) * rowH;

  const root = svg('svg', { class: 'keyboard__svg', width, height, viewBox: `0 0 ${width} ${height}` });
  const keys = new Map<number, SVGRectElement>();
  const whiteLayer = svg('g');
  const blackLayer = svg('g');
  root.append(whiteLayer, blackLayer);

  // White keys fill their row (and the half rows of neighbouring black keys), like a real keyboard.
  for (let m = p.low; m <= p.high; m++) {
    if (isBlack(m)) continue;
    const top = m + 1 <= p.high && isBlack(m + 1) ? yOf(m) - rowH / 2 : yOf(m);
    const bottom = m - 1 >= p.low && isBlack(m - 1) ? yOf(m) + rowH * 1.5 : yOf(m) + rowH;
    const r = svg('rect', { x: 0, y: Math.max(0, top), width: width - 1, height: Math.min(height, bottom) - Math.max(0, top), class: 'key key--white', 'data-midi': m });
    whiteLayer.append(r);
    keys.set(m, r);
    if (m % 12 === 0) {
      const label = svg('text', { x: width - 6, y: yOf(m) + rowH - 4, class: 'key__label', 'text-anchor': 'end' });
      label.textContent = `C${Math.floor(m / 12) - 1}`;
      whiteLayer.append(label);
    }
  }
  for (let m = p.low; m <= p.high; m++) {
    if (!isBlack(m)) continue;
    const r = svg('rect', { x: 0, y: yOf(m), width: blackW, height: rowH, rx: 2, class: 'key key--black', 'data-midi': m });
    blackLayer.append(r);
    keys.set(m, r);
  }

  // Pointer handling: press, slide across keys, release.
  let held: number | null = null;
  const midiAt = (e: PointerEvent): number | null => {
    const v = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.getAttribute('data-midi');
    return v ? Number(v) : null;
  };
  const press = (m: number | null) => {
    if (m === held) return;
    if (held !== null) {
      p.onUp(held);
      keys.get(held)?.classList.remove('is-pressed');
    }
    held = m;
    if (m !== null) {
      p.onDown(m);
      keys.get(m)?.classList.add('is-pressed');
    }
  };
  root.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    root.setPointerCapture(e.pointerId);
    press(midiAt(e));
  });
  root.addEventListener('pointermove', (e) => held !== null && press(midiAt(e)));
  root.addEventListener('pointerup', () => press(null));
  root.addEventListener('pointercancel', () => press(null));

  const el = h('div', { class: 'keyboard' }, root);
  let lastActive = new Set<number>();
  return {
    el,
    setActive(notes) {
      for (const m of lastActive) if (!notes.has(m)) keys.get(m)?.classList.remove('is-active');
      for (const m of notes) keys.get(m)?.classList.add('is-active');
      lastActive = new Set(notes);
    },
  };
}
