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
