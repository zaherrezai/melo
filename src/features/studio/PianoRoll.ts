import { h, svg, token } from '../../components/dom';
import type { Note, Pattern } from '../../models';
import { BEATS_PER_BAR, MAX_BARS, uid } from '../../models';
import { isBlack, PianoKeyboard } from './PianoKeyboard';
import { t } from '../../i18n';

const GRID = 0.25; // beats (sixteenth)
const EDGE_IN = 12; // resize grab zone inside a note's end (px; at most 40% of a short note)
const EDGE_OUT = 8; // and just past its end, so thin or short notes are easy to grab

export interface PianoRollProps {
  low: number;
  high: number;
  getPattern: () => Pattern;
  getTool: () => 'draw' | 'erase';
  onPreview: (midi: number) => void; // plays a note while editing
  onCommit: () => void; // notes changed (save + notify)
  onKeyDown: (midi: number) => void; // a piano key on the left was pressed
  onKeyUp: (midi: number) => void;
  /** A short part to loop while listening (whole beats), or null for the whole clip. */
  getLoop?: () => LoopRange | null;
  onLoopChange?: (range: LoopRange | null) => void;
}

export interface LoopRange {
  start: number; // beats
  end: number;
}

export interface PianoRollHandle {
  el: HTMLElement;
  render(): void;
  setPlayhead(beat: number | null): void;
  setCursor(beat: number | null): void; // where the next played note is written
  setActive(notes: Set<number>): void; // light up piano keys
  scrollToNotes(): void;
}

type Drag =
  | { kind: 'move'; note: Note; grabBeat: number; grabPitch: number; origStart: number; origPitch: number; moved: boolean }
  | { kind: 'resize'; note: Note; origDuration: number; startX: number }
  | { kind: 'resizeStart'; note: Note; origStart: number; origDuration: number; startX: number }
  | { kind: 'create'; note: Note; anchor: number }
  | { kind: 'erase' };

/** Notes as rectangles you can draw, move, stretch and erase. Always left-to-right. */
export function PianoRoll(p: PianoRollProps): PianoRollHandle {
  const rowH = token('--roll-row-height');
  const beatW = token('--roll-beat-width');
  const rows = p.high - p.low + 1;
  const height = rows * rowH;
  let lastDuration = 1;

  const keyboard = PianoKeyboard({ low: p.low, high: p.high, onDown: p.onKeyDown, onUp: p.onKeyUp });
  const grid = svg('svg', { class: 'roll__grid', height });
  const bgLayer = svg('g');
  const noteLayer = svg('g');
  const playhead = svg('line', { class: 'roll__playhead', y1: 0, y2: height, x1: 0, x2: 0, visibility: 'hidden' });
  const cursor = svg('line', { class: 'roll__cursor', y1: 0, y2: height, x1: 0, x2: 0, visibility: 'hidden' });
  grid.append(bgLayer, noteLayer, cursor, playhead);

  // Ruler with bar numbers above the notes: drag on it to loop only a part.
  const rulerH = token('--roll-ruler-height');
  const ruler = svg('svg', { class: 'roll__ruler', height: rulerH });
  const loopBand = svg('rect', { class: 'roll__loop', y: 0, height, visibility: 'hidden' });
  grid.insertBefore(loopBand, noteLayer);
  const scroller = h(
    'div',
    { class: 'roll__scroll', dir: 'ltr' },
    h('div', { class: 'roll__gutter-wrap' }, h('div', { class: 'roll__corner', title: t('studio.loopHint') }), keyboard.el),
    h('div', { class: 'roll__grid-wrap' }, ruler, grid),
  );
  const el = h('div', { class: 'roll' }, scroller);

  const yOf = (pitch: number) => (p.high - pitch) * rowH;
  const pitchAt = (y: number) => Math.max(p.low, Math.min(p.high, p.high - Math.floor(y / rowH)));
  const beatAt = (x: number) => Math.max(0, x / beatW);
  const snap = (b: number) => Math.floor(b / GRID) * GRID;

  function drawBackground(width: number, totalBeats: number) {
    bgLayer.replaceChildren();
    for (let m = p.low; m <= p.high; m++) {
      if (isBlack(m)) bgLayer.append(svg('rect', { x: 0, y: yOf(m), width, height: rowH, class: 'roll__row--black' }));
      if (m % 12 === 0) bgLayer.append(svg('line', { x1: 0, x2: width, y1: yOf(m) + rowH, y2: yOf(m) + rowH, class: 'roll__line' }));
    }
    for (let b = 0; b <= totalBeats; b += GRID) {
      const cls = b % BEATS_PER_BAR === 0 ? 'roll__line--bar' : b % 1 === 0 ? 'roll__line--beat' : 'roll__line--sub';
      bgLayer.append(svg('line', { x1: b * beatW, x2: b * beatW, y1: 0, y2: height, class: cls }));
    }
  }

  function drawNotes() {
    noteLayer.replaceChildren();
    for (const n of p.getPattern().notes) {
      const r = svg('rect', {
        x: n.start * beatW + 1,
        y: yOf(n.pitch) + 1,
        width: Math.max(4, n.duration * beatW - 2),
        height: rowH - 2,
        rx: 3,
        class: 'roll__note',
        'data-id': n.id,
        // Softer notes look fainter, so loud and quiet parts of a hum can be seen.
        'fill-opacity': (0.45 + 0.55 * Math.min(1, Math.max(0, n.velocity ?? 0.8))).toFixed(2),
      });
      noteLayer.append(r);
    }
  }

  function drawRuler(width: number, totalBeats: number) {
    ruler.setAttribute('width', String(width));
    ruler.replaceChildren(svg('rect', { x: 0, y: 0, width, height: rulerH, class: 'roll__ruler-bg' }));
    const loop = p.getLoop?.() ?? null;
    if (loop) {
      ruler.append(svg('rect', { x: loop.start * beatW, y: 0, width: (loop.end - loop.start) * beatW, height: rulerH, rx: 3, class: 'roll__ruler-loop' }));
      loopBand.setAttribute('x', String(loop.start * beatW));
      loopBand.setAttribute('width', String((loop.end - loop.start) * beatW));
      loopBand.setAttribute('visibility', 'visible');
    } else loopBand.setAttribute('visibility', 'hidden');
    for (let b = 0; b < totalBeats; b++) {
      const isBar = b % BEATS_PER_BAR === 0;
      ruler.append(svg('line', { x1: b * beatW, x2: b * beatW, y1: isBar ? 0 : rulerH * 0.6, y2: rulerH, class: 'roll__ruler-tick' }));
      if (isBar) {
        const label = svg('text', { x: b * beatW + 4, y: rulerH - 6, class: 'roll__ruler-label' });
        const bar = b / BEATS_PER_BAR + 1;
        label.textContent = bar > p.getPattern().bars ? `+ ${bar}` : String(bar);
        ruler.append(label);
      }
    }
  }

  /** One empty bar is shown after the clip: drawing there makes the clip longer. */
  const editableBeats = () => Math.min(MAX_BARS, p.getPattern().bars + 1) * BEATS_PER_BAR;

  function render() {
    const pat = p.getPattern();
    const totalBeats = editableBeats();
    const width = totalBeats * beatW;
    grid.setAttribute('width', String(width));
    drawBackground(width, totalBeats);
    const clipEnd = pat.bars * BEATS_PER_BAR;
    if (totalBeats > clipEnd) {
      const extra = svg('rect', { x: clipEnd * beatW, y: 0, width: (totalBeats - clipEnd) * beatW, height, class: 'roll__extra' });
      const tip = svg('title');
      tip.textContent = t('studio.extraBar');
      extra.append(tip);
      bgLayer.append(extra);
    }
    drawRuler(width, totalBeats);
    drawNotes();
  }

  // ---- loop range on the ruler ----
  let loopDrag: { from: number; moved: boolean } | null = null;
  const beatOnRuler = (e: PointerEvent) => Math.max(0, Math.min(p.getPattern().bars * BEATS_PER_BAR - 1, Math.floor((e.clientX - ruler.getBoundingClientRect().left) / beatW)));
  ruler.addEventListener('pointerdown', (e) => {
    if (!p.onLoopChange) return;
    ruler.setPointerCapture(e.pointerId);
    loopDrag = { from: beatOnRuler(e), moved: false };
  });
  ruler.addEventListener('pointermove', (e) => {
    if (!loopDrag || !p.onLoopChange) return;
    const at = beatOnRuler(e);
    if (at === loopDrag.from && !loopDrag.moved) return;
    loopDrag.moved = true;
    p.onLoopChange({ start: Math.min(loopDrag.from, at), end: Math.max(loopDrag.from, at) + 1 });
    render();
  });
  const endLoopDrag = () => {
    if (!loopDrag || !p.onLoopChange) return;
    // A click without dragging: loop that one beat, or clear the loop if one is set.
    if (!loopDrag.moved) p.onLoopChange(p.getLoop?.() ? null : { start: loopDrag.from, end: loopDrag.from + 1 });
    loopDrag = null;
    render();
  };
  ruler.addEventListener('pointerup', endLoopDrag);
  ruler.addEventListener('pointercancel', endLoopDrag);

  // ---- editing ----
  let drag: Drag | null = null;

  const local = (e: PointerEvent) => {
    const r = grid.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const noteFromEvent = (e: PointerEvent): Note | undefined => {
    const id = (e.target as Element).getAttribute?.('data-id');
    if (id) return p.getPattern().notes.find((n) => n.id === id);
    return noteNear(local(e)).note;
  };
  /**
   * The note under (or right next to) the pointer and which part of it: notes are thin, so the row above
   * and below count too when rows are small, and the ends have a wide grab zone (also just outside the note).
   */
  const noteNear = ({ x, y }: { x: number; y: number }): { note?: Note; part: 'start' | 'end' | 'body' } => {
    const rowPitch = pitchAt(y);
    const slack = rowH < 20 ? 1 : 0;
    let best: { note: Note; part: 'start' | 'end' | 'body'; score: number } | undefined;
    for (const n of p.getPattern().notes) {
      const dp = Math.abs(n.pitch - rowPitch);
      if (dp > slack) continue;
      const x0 = n.start * beatW;
      const x1 = (n.start + n.duration) * beatW;
      if (x < x0 - 4 || x > x1 + EDGE_OUT) continue;
      const zone = Math.min(EDGE_IN, (x1 - x0) * 0.4);
      const part = x >= x1 - zone ? 'end' : x <= x0 + Math.min(6, (x1 - x0) * 0.2) && x1 - x0 > 24 ? 'start' : 'body';
      const score = dp * 1000 + (x > x1 ? x - x1 : x < x0 ? x0 - x : 0);
      if (!best || score < best.score) best = { note: n, part, score };
    }
    return best ? { note: best.note, part: best.part } : { part: 'body' };
  };
  const removeNote = (note: Note) => {
    const pat = p.getPattern();
    pat.notes = pat.notes.filter((n) => n !== note);
  };

  grid.addEventListener('contextmenu', (e) => e.preventDefault());

  grid.addEventListener('pointerdown', (e) => {
    if (e.button === 2) {
      const note = noteFromEvent(e);
      if (note) {
        removeNote(note);
        drawNotes();
        p.onCommit();
      }
      return;
    }
    grid.setPointerCapture(e.pointerId);
    const { x, y } = local(e);
    const near = noteNear({ x, y });
    const note = near.note ?? noteFromEvent(e);
    const pat = p.getPattern();

    if (p.getTool() === 'erase') {
      if (note) {
        removeNote(note);
        drawNotes();
      }
      drag = { kind: 'erase' };
      return;
    }

    if (note) {
      if (near.note === note && near.part === 'end') drag = { kind: 'resize', note, origDuration: note.duration, startX: x };
      else if (near.note === note && near.part === 'start') drag = { kind: 'resizeStart', note, origStart: note.start, origDuration: note.duration, startX: x };
      else drag = { kind: 'move', note, grabBeat: beatAt(x), grabPitch: pitchAt(y), origStart: note.start, origPitch: note.pitch, moved: false };
      p.onPreview(note.pitch);
      return;
    }

    const start = snap(beatAt(x));
    if (start >= editableBeats()) return;
    const created: Note = { id: uid('n'), pitch: pitchAt(y), start, duration: Math.min(lastDuration, editableBeats() - start), velocity: 0.8 };
    pat.notes.push(created);
    drag = { kind: 'create', note: created, anchor: start };
    p.onPreview(created.pitch);
    drawNotes();
  });

  grid.addEventListener('pointermove', (e) => {
    const { x, y } = local(e);
    if (!drag) {
      const near = noteNear({ x, y });
      grid.style.cursor = p.getTool() === 'erase' ? 'not-allowed' : near.note && near.part !== 'body' ? 'ew-resize' : near.note ? 'grab' : 'crosshair';
      return;
    }
    const total = editableBeats();
    if (drag.kind === 'erase') {
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.getAttribute('data-id');
      const note = hit ? p.getPattern().notes.find((n) => n.id === hit) : undefined;
      if (note) {
        removeNote(note);
        drawNotes();
      }
    } else if (drag.kind === 'move') {
      const dBeat = Math.round((beatAt(x) - drag.grabBeat) / GRID) * GRID;
      const dPitch = pitchAt(y) - drag.grabPitch;
      const n = drag.note;
      const newStart = Math.max(0, Math.min(total - GRID, drag.origStart + dBeat));
      const newPitch = Math.max(p.low, Math.min(p.high, drag.origPitch + dPitch));
      if (newPitch !== n.pitch) p.onPreview(newPitch);
      if (newStart !== n.start || newPitch !== n.pitch) drag.moved = true;
      n.start = newStart;
      n.pitch = newPitch;
      n.duration = Math.min(n.duration, total - n.start);
      drawNotes();
    } else if (drag.kind === 'resize') {
      const n = drag.note;
      const d = Math.round((drag.origDuration + (x - drag.startX) / beatW) / GRID) * GRID;
      n.duration = Math.max(GRID, Math.min(total - n.start, d));
      drawNotes();
    } else if (drag.kind === 'resizeStart') {
      // the left end: the note's end stays put
      const n = drag.note;
      const end = drag.origStart + drag.origDuration;
      const st = Math.round((drag.origStart + (x - drag.startX) / beatW) / GRID) * GRID;
      n.start = Math.max(0, Math.min(end - GRID, st));
      n.duration = end - n.start;
      drawNotes();
    } else if (drag.kind === 'create') {
      const end = Math.ceil(beatAt(x) / GRID) * GRID;
      const n = drag.note;
      n.duration = Math.max(GRID, Math.min(total - n.start, end - drag.anchor));
      drawNotes();
    }
  });

  const finish = () => {
    if (!drag) return;
    if (drag.kind === 'resize' || drag.kind === 'resizeStart' || drag.kind === 'create') lastDuration = drag.note.duration;
    drag = null;
    p.onCommit();
  };
  grid.addEventListener('pointerup', finish);
  grid.addEventListener('pointercancel', finish);

  // Double-click a note to delete it.
  grid.addEventListener('dblclick', (e) => {
    const id = (e.target as Element).getAttribute?.('data-id');
    const note = id ? p.getPattern().notes.find((n) => n.id === id) : undefined;
    if (note) {
      removeNote(note);
      drawNotes();
      p.onCommit();
    }
  });

  render();

  return {
    el,
    render,
    setPlayhead(beat) {
      if (beat === null) {
        playhead.setAttribute('visibility', 'hidden');
        return;
      }
      playhead.setAttribute('visibility', 'visible');
      playhead.setAttribute('x1', String(beat * beatW));
      playhead.setAttribute('x2', String(beat * beatW));
    },
    setCursor(beat) {
      cursor.setAttribute('visibility', beat === null ? 'hidden' : 'visible');
      if (beat !== null) {
        cursor.setAttribute('x1', String(beat * beatW));
        cursor.setAttribute('x2', String(beat * beatW));
      }
    },
    setActive: keyboard.setActive,
    scrollToNotes() {
      const notes = p.getPattern().notes;
      const center = notes.length ? notes.reduce((s, n) => s + n.pitch, 0) / notes.length : 66;
      scroller.scrollTop = Math.max(0, yOf(Math.round(center)) - scroller.clientHeight / 2);
      scroller.scrollLeft = 0;
    },
  };
}
