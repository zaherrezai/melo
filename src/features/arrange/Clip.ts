import { h, svg } from '../../components/dom';
import { icon } from '../../components/icons';
import type { Clip as ClipModel, Pattern } from '../../models';
import { BEATS_PER_BAR } from '../../models';
import { t, type TextKey } from '../../i18n';
import { getPlugin } from '../../audio/plugins/registry';

export interface ClipViewProps {
  name: string;
  color: string; // CSS color of the row kind
  pattern: Pattern;
  clip?: ClipModel; // absent in the library
  selected?: boolean;
  transpose?: number;
}

/**
 * Mini picture of the notes inside a clip: one path for all notes (a clip of a whole song can hold
 * thousands of notes; one element per note made Arrange slow to redraw).
 */
function notePreview(pattern: Pattern, bars: number): SVGSVGElement {
  const beats = bars * BEATS_PER_BAR;
  let lo = 60;
  let hi = -Infinity;
  for (const n of pattern.notes) {
    if (n.start >= beats) continue;
    if (n.pitch < lo) lo = n.pitch;
    if (n.pitch > hi) hi = n.pitch;
  }
  hi = Math.max(hi, lo + 6);
  const range = hi - lo + 1;
  const root = svg('svg', { class: 'clip__preview', viewBox: `0 0 ${beats} ${range}`, preserveAspectRatio: 'none' });
  let d = '';
  for (const n of pattern.notes) {
    if (n.start >= beats) continue;
    const w = Math.max(0.15, n.duration - 0.05);
    d += `M${+n.start.toFixed(3)} ${hi - n.pitch}h${+w.toFixed(3)}v0.8h-${+w.toFixed(3)}z`;
  }
  if (d) root.append(svg('path', { d, class: 'clip__note' }));
  return root;
}

/** A small "bundle": name, row color and a tiny preview of its notes. Marks show slide and own effects. */
export function ClipView(p: ClipViewProps): HTMLElement {
  const c = p.clip;
  const bars = c?.length ?? p.pattern.bars;
  const marks = h('span', { class: 'clip__marks' });
  if (c && c.slide.mode !== 'off') marks.append(h('span', { class: 'clip__mark', title: t('arrange.hasSlide'), html: icon('slide') }));
  if (c?.effects) marks.append(h('span', { class: 'clip__dot', title: t('arrange.hasEffects') }));
  // The effects dropped on this clip, by name (a dot alone did not say which).
  const names = (c?.plugins ?? []).map((slot) => {
    const plugin = getPlugin(slot.pluginId);
    return { name: plugin ? t(`plugin.${plugin.name}` as TextKey) : slot.pluginId, off: !!slot.bypass };
  });
  const tags = names.length
    ? h(
        'div',
        { class: 'clip__tags', title: names.map((n) => n.name).join(' · ') },
        names.slice(0, 3).map((n) => h('span', { class: `clip__tag${n.off ? ' is-off' : ''}` }, n.name)),
        names.length > 3 ? h('span', { class: 'clip__tag' }, `+${names.length - 3}`) : null,
      )
    : null;
  const shift = c?.transpose ?? 0;
  return h(
    'div',
    {
      class: `clip${p.selected ? ' is-selected' : ''}${c ? '' : ' clip--library'}`,
      style: `--clip-color: ${p.color};${c ? ` grid-column: ${c.start + 1} / span ${c.length};` : ''}`,
      'data-clip': c?.id,
      'data-pattern': p.pattern.id,
    },
    h('div', { class: 'clip__head' }, h('span', { class: 'clip__name' }, p.name), shift ? h('span', { class: 'clip__shift' }, shift > 0 ? '↑' : '↓') : null, marks),
    tags,
    notePreview(p.pattern, bars),
  );
}

const GAIN_MIN = -24;
const GAIN_MAX = 6;
const gainTop = (db: number) => 36 + ((GAIN_MAX - db) / (GAIN_MAX - GAIN_MIN)) * 58; // % from the top (below the name)
const dbText = (db: number) => (db === 0 ? '0 dB' : `${db > 0 ? '+' : '−'}${Math.abs(db)} dB`);

/**
 * Clip volume right on the clip: a thin line you drag up (louder) or down (quieter), like a gain
 * line in a DAW. Double-click puts it back to 0 dB. onDone saves (one undo step).
 */
export function attachClipGain(view: HTMLElement, clip: ClipModel, onDone: () => void): void {
  const label = h('span', { class: 'clip__gain-label' });
  const line = h('div', { class: 'clip__gain', title: `${t('arrange.clipVolume')}: ${dbText(clip.volume ?? 0)}` }, label);
  const paint = (db: number) => {
    line.style.top = `${gainTop(db)}%`;
    label.textContent = dbText(db);
    line.classList.toggle('is-changed', db !== 0);
  };
  paint(clip.volume ?? 0);
  line.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    line.setPointerCapture(e.pointerId);
    line.classList.add('is-dragging');
    const startY = e.clientY;
    const start = clip.volume ?? 0;
    const h0 = view.getBoundingClientRect().height * 0.58;
    const move = (ev: PointerEvent) => {
      const db = Math.round(Math.min(GAIN_MAX, Math.max(GAIN_MIN, start - ((ev.clientY - startY) / h0) * (GAIN_MAX - GAIN_MIN))));
      clip.volume = db || undefined;
      paint(db);
    };
    const up = () => {
      line.removeEventListener('pointermove', move);
      line.classList.remove('is-dragging');
      if ((clip.volume ?? 0) !== start) onDone();
    };
    line.addEventListener('pointermove', move);
    line.addEventListener('pointerup', up, { once: true });
    line.addEventListener('pointercancel', up, { once: true });
  });
  line.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    if (clip.volume) {
      clip.volume = undefined;
      paint(0);
      onDone();
    }
  });
  line.addEventListener('click', (e) => e.stopPropagation());
  view.append(line);
}
