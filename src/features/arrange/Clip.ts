import { h, svg } from '../../components/dom';
import { icon } from '../../components/icons';
import type { Clip as ClipModel, Pattern } from '../../models';
import { BEATS_PER_BAR } from '../../models';
import { t } from '../../i18n';

export interface ClipViewProps {
  name: string;
  color: string; // CSS color of the row kind
  pattern: Pattern;
  clip?: ClipModel; // absent in the library
  selected?: boolean;
  transpose?: number;
}

/** Mini picture of the notes inside a clip. */
function notePreview(pattern: Pattern, bars: number): SVGSVGElement {
  const beats = bars * BEATS_PER_BAR;
  const notes = pattern.notes.filter((n) => n.start < beats);
  const lo = Math.min(...notes.map((n) => n.pitch), 60);
  const hi = Math.max(...notes.map((n) => n.pitch), lo + 6);
  const range = hi - lo + 1;
  const root = svg('svg', { class: 'clip__preview', viewBox: `0 0 ${beats} ${range}`, preserveAspectRatio: 'none' });
  for (const n of notes) {
    root.append(svg('rect', { x: n.start, y: hi - n.pitch, width: Math.max(0.15, n.duration - 0.05), height: 0.8, class: 'clip__note' }));
  }
  return root;
}

/** A small "bundle": name, row color and a tiny preview of its notes. Marks show slide and own effects. */
export function ClipView(p: ClipViewProps): HTMLElement {
  const c = p.clip;
  const bars = c?.length ?? p.pattern.bars;
  const marks = h('span', { class: 'clip__marks' });
  if (c && c.slide.mode !== 'off') marks.append(h('span', { class: 'clip__mark', title: t('arrange.hasSlide'), html: icon('slide') }));
  if (c?.effects || c?.plugins?.length) marks.append(h('span', { class: 'clip__dot', title: t('arrange.hasEffects') }));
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
    notePreview(p.pattern, bars),
  );
}
