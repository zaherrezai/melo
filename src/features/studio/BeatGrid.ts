import { h } from '../../components/dom';
import type { Note, Pattern } from '../../models';
import { BEATS_PER_BAR, uid } from '../../models';
import type { DrumLane } from '../../audio/drums';
import { t, type TextKey } from '../../i18n';
import type { PianoRollHandle } from './PianoRoll';

const STEP = 0.25; // beats per step (sixteenth)
const SOFT = 0.45;
const LOUD = 0.9;

export interface BeatGridProps {
  getPattern: () => Pattern;
  onPreview: (pitch: number, velocity: number) => void;
  onCommit: () => void; // steps changed (save + undo point)
  /** The drums to show, top to bottom. */
  getLanes: () => DrumLane[];
  /** "+ Add drum" under the rows. */
  onAddDrum?: () => void;
  /** × on a drum name: take that drum (and its hits) out of the beat. */
  onRemoveLane?: (laneId: string) => void;
  /** The drum whose settings are open; clicking a drum name selects it. */
  getSelectedLane?: () => string | null;
  onSelectLane?: (laneId: string) => void;
}

/**
 * The beat grid shown in Studio when a drum kit is chosen: one row per drum, 16 steps per bar.
 * Click a step to add or remove a hit, drag to paint several, Shift+click for a soft hit.
 * Same handle as the piano roll, so the Studio page can use either. Always left-to-right.
 */
export function BeatGrid(p: BeatGridProps): PianoRollHandle {
  const grid = h('div', { class: 'beat__grid', role: 'grid', 'aria-label': t('studio.beat') });
  const scroller = h('div', { class: 'beat__scroll', dir: 'ltr' }, grid);
  const el = h('div', { class: 'beat' }, scroller);

  let columns: HTMLElement[][] = [];
  let labels = new Map<number, HTMLElement>();
  let playStep = -1;
  let cursorStep = -1;
  let paint: { add: boolean; velocity: number } | null = null;
  let changed = false;

  const stepOf = (n: Note) => Math.round(n.start / STEP);
  const find = (pitch: number, step: number) => p.getPattern().notes.find((n) => n.pitch === pitch && stepOf(n) === step);

  function apply(pitch: number, step: number, cell: HTMLElement) {
    if (!paint) return;
    const pattern = p.getPattern();
    const existing = find(pitch, step);
    if (paint.add && !existing) {
      pattern.notes.push({ id: uid('n'), pitch, start: step * STEP, duration: STEP, velocity: paint.velocity });
      p.onPreview(pitch, paint.velocity);
    } else if (!paint.add && existing) {
      pattern.notes.splice(pattern.notes.indexOf(existing), 1);
    } else return;
    changed = true;
    paintCell(cell, find(pitch, step));
  }

  function paintCell(cell: HTMLElement, note: Note | undefined) {
    cell.classList.toggle('is-on', !!note);
    cell.classList.toggle('is-soft', !!note && note.velocity < 0.6);
    cell.setAttribute('aria-pressed', String(!!note));
  }

  const endPaint = () => {
    if (!paint) return;
    paint = null;
    if (changed) p.onCommit();
    changed = false;
  };
  window.addEventListener('pointerup', endPaint);
  window.addEventListener('pointercancel', endPaint);

  function render() {
    const pattern = p.getPattern();
    const steps = pattern.bars * BEATS_PER_BAR / STEP;
    grid.style.setProperty('--beat-steps', String(steps));
    const byKey = new Map<string, Note>();
    for (const n of pattern.notes) byKey.set(`${n.pitch}:${stepOf(n)}`, n);
    columns = Array.from({ length: steps }, () => []);
    labels = new Map();
    const cells: HTMLElement[] = [];
    for (const lane of p.getLanes()) {
      const name = t(`drum.${lane.id}` as TextKey);
      const selected = p.getSelectedLane?.() === lane.id;
      const label = h(
        'button',
        {
          type: 'button',
          class: `beat__label${selected ? ' is-selected' : ''}`,
          onClick: () => {
            p.onPreview(lane.pitch, LOUD);
            p.onSelectLane?.(lane.id);
          },
          title: name,
        },
        h('span', {}, name),
        lane.key ? h('kbd', { class: 'beat__key' }, lane.key.replace('Key', '')) : null,
        p.onRemoveLane
          ? h('span', {
              class: 'beat__remove',
              role: 'button',
              title: t('drums.remove'),
              'aria-label': t('drums.remove'),
              onClick: (e: MouseEvent) => {
                e.stopPropagation();
                p.onRemoveLane!(lane.id);
              },
            }, '×')
          : null,
      );
      labels.set(lane.pitch, label);
      cells.push(label);
      for (let s = 0; s < steps; s++) {
        const cls = ['beat__cell'];
        if (s % 16 === 0) cls.push('is-bar');
        else if (s % 4 === 0) cls.push('is-beat');
        if (Math.floor(s / 4) % 2 === 1) cls.push('is-alt');
        const cell = h('button', {
          type: 'button',
          class: cls.join(' '),
          'aria-label': `${name} ${s + 1}`,
          onPointerdown: (e: PointerEvent) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
            paint = { add: !find(lane.pitch, s), velocity: e.shiftKey ? SOFT : LOUD };
            apply(lane.pitch, s, cell);
          },
          onPointerenter: () => apply(lane.pitch, s, cell),
          onKeydown: (e: KeyboardEvent) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            paint = { add: !find(lane.pitch, s), velocity: e.shiftKey ? SOFT : LOUD };
            apply(lane.pitch, s, cell);
            endPaint();
          },
        });
        paintCell(cell, byKey.get(`${lane.pitch}:${s}`));
        columns[s].push(cell);
        cells.push(cell);
      }
    }
    if (p.onAddDrum)
      cells.push(h('button', { type: 'button', class: 'beat__add', onClick: p.onAddDrum }, '+ ', t('drums.add')));
    grid.replaceChildren(...cells);
    const ps = playStep;
    const cs = cursorStep;
    playStep = cursorStep = -1;
    markColumn('is-now', ps, (v) => (playStep = v));
    markColumn('is-cursor', cs, (v) => (cursorStep = v));
  }

  function markColumn(cls: string, step: number, set: (v: number) => void) {
    grid.querySelectorAll(`.beat__cell.${cls}`).forEach((c) => c.classList.remove(cls));
    if (step >= 0 && columns[step]) columns[step].forEach((c) => c.classList.add(cls));
    set(step);
  }

  return {
    el,
    render,
    setPlayhead: (beat) => {
      const s = beat === null ? -1 : Math.floor(beat / STEP);
      if (s !== playStep) markColumn('is-now', s, (v) => (playStep = v));
    },
    setCursor: (beat) => {
      const s = beat === null ? -1 : Math.round(beat / STEP);
      if (s !== cursorStep) markColumn('is-cursor', s, (v) => (cursorStep = v));
    },
    setActive: (pitches) => labels.forEach((label, pitch) => label.classList.toggle('is-active', pitches.has(pitch))),
    scrollToNotes: () => undefined,
  };
}
