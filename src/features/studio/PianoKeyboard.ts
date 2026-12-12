import { h, svg, token } from '../../components/dom';

const BLACK = new Set([1, 3, 6, 8, 10]);
export const isBlack = (midi: number) => BLACK.has(((midi % 12) + 12) % 12);

export interface PianoKeyboardProps {
  low: number; // lowest MIDI note (should be a C)
  high: number; // highest MIDI note
  onDown: (midi: number) => void;
  onUp: (midi: number) => void;
}

export interface PianoKeyboardHandle {
  el: HTMLElement;
  setActive(notes: Set<number>): void;
}

/** Piano keys drawn in SVG: 7 white + 5 black keys per octave. The active note turns the accent color. */
export function PianoKeyboard(p: PianoKeyboardProps): PianoKeyboardHandle {
  const ww = token('--white-key-width');
  const wh = token('--white-key-height');
  const bw = token('--black-key-width');
  const bh = token('--black-key-height');

  const whites: number[] = [];
  for (let m = p.low; m <= p.high; m++) if (!isBlack(m)) whites.push(m);
  const width = whites.length * ww;
  const root = svg('svg', { class: 'keyboard__svg', width, height: wh, viewBox: `0 0 ${width} ${wh}` });
  const keys = new Map<number, SVGRectElement>();

  const whiteLayer = svg('g');
  const blackLayer = svg('g');
  whites.forEach((m, i) => {
    const r = svg('rect', { x: i * ww + 0.5, y: 0.5, width: ww - 1, height: wh - 1, rx: 3, class: 'key key--white', 'data-midi': m });
    whiteLayer.append(r);
    keys.set(m, r);
    if (m % 12 === 0) {
      const label = svg('text', { x: i * ww + ww / 2, y: wh - 8, class: 'key__label', 'text-anchor': 'middle' });
      label.textContent = `C${Math.floor(m / 12) - 1}`;
      whiteLayer.append(label);
    }
    const black = m + 1;
    if (black <= p.high && isBlack(black)) {
      const r2 = svg('rect', { x: (i + 1) * ww - bw / 2, y: 0, width: bw, height: bh, rx: 2, class: 'key key--black', 'data-midi': black });
      blackLayer.append(r2);
      keys.set(black, r2);
    }
  });
  root.append(whiteLayer, blackLayer);

  // Pointer handling: press, slide across keys, release.
  let held: number | null = null;
  const midiAt = (e: PointerEvent): number | null => {
    const target = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
    const v = target?.getAttribute('data-midi');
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
  root.addEventListener('pointermove', (e) => {
    if (held !== null) press(midiAt(e));
  });
  const end = () => press(null);
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);

  const el = h('div', { class: 'keyboard', dir: 'ltr' }, root);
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
