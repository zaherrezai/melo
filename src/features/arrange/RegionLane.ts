import { h } from '../../components/dom';
import { t, type TextKey } from '../../i18n';
import { store } from '../../state/store';
import { BEATS_PER_BAR, regionLayers, uid, type EffectRegion, type RegionType, type Track } from '../../models';
import { getPlugin } from '../../audio/plugins/registry';
import { DRAG_PLUGIN } from '../../components/PluginSlots';

/** Drag data of a time-effect chip (effects strip → a row). */
export const DRAG_REGION = 'application/x-melo-region';

const EDGE = 7; // px at each end of a region that resizes it
const MOVE_THRESHOLD = 3;

export const regionName = (type: RegionType) => t(`region.${type}` as TextKey);

/**
 * What drawing on a strip makes: a time effect ("fadeOut") or an ordinary effect box ("fx:melo.room").
 */
export type Brush = RegionType | `fx:${string}`;
export const isFxBrush = (b: string): b is `fx:${string}` => b.startsWith('fx:');

/** The name shown on a box or a chip. */
export function brushName(b: Brush): string {
  if (!isFxBrush(b)) return regionName(b);
  const plugin = getPlugin(b.slice(3));
  return plugin ? t(`plugin.${plugin.name}` as TextKey) : b.slice(3);
}
export const regionLabel = (r: EffectRegion) => (r.type === 'effect' && r.plugin ? brushName(`fx:${r.plugin.pluginId}`) : regionName(r.type));
const regionClass = (b: Brush) => (isFxBrush(b) ? 'region--effect' : `region--${b}`);
const brushOf = (r: EffectRegion): Brush => (r.type === 'effect' && r.plugin ? `fx:${r.plugin.pluginId}` : r.type);

export interface RegionLaneProps {
  lane: HTMLElement; // the row's lane: the strip is added to it, and time-effect chips can be dropped on it
  track: Track;
  barWidth: number; // px
  snap: number; // beats
  selectedId: string | null;
  brush: () => Brush; // what drawing on the strip makes
  onSelect: (id: string) => void;
}

/** Every region of the project with its row. */
export function findRegion(id: string): { track: Track; region: EffectRegion } | null {
  for (const track of store.project.tracks) {
    const region = track.regions?.find((r) => r.id === id);
    if (region) return { track, region };
  }
  return null;
}

export function addRegion(track: Track, brush: Brush, start: number, length: number): EffectRegion {
  const base = { id: uid('r'), start: Math.max(0, start), length: Math.max(0.25, length) };
  const region: EffectRegion = isFxBrush(brush)
    ? { ...base, type: 'effect', amount: 1, plugin: { id: uid('s'), pluginId: brush.slice(3), params: {} } }
    : { ...base, type: brush, amount: 0.8 };
  store.update(() => (track.regions ??= []).push(region));
  return region;
}

/**
 * The thin strip at the bottom of a row that holds its effect regions.
 * Empty part: press and drag to draw one (a click makes one bar). A region: drag to move (also to another row),
 * drag an end to make it longer or shorter, click to select it.
 */
export function RegionLane(p: RegionLaneProps): HTMLElement {
  const bw = p.barWidth;
  const px = (beats: number) => (beats / BEATS_PER_BAR) * bw;
  const strip = h('div', { class: 'fxlane', 'data-track': p.track.id, title: t('region.stripHint') });
  // Overlapping effects stack: each layer is its own line in the strip (and its own chain in the sound).
  const layers = regionLayers(p.track.regions ?? []);
  strip.style.setProperty('--fx-layers', String(Math.max(1, layers.count)));

  const place = (el: HTMLElement, start: number, length: number) => {
    el.style.left = `${px(start)}px`;
    el.style.width = `${Math.max(6, px(length))}px`;
  };

  for (const r of p.track.regions ?? []) {
    const el = h(
      'div',
      { class: `region ${regionClass(brushOf(r))}${r.id === p.selectedId ? ' is-selected' : ''}`, 'data-region': r.id, title: regionLabel(r) },
      h('span', { class: 'region__edge region__edge--start' }),
      h('span', { class: 'region__name' }, regionLabel(r)),
      h('span', { class: 'region__edge region__edge--end' }),
    );
    place(el, r.start, r.length);
    el.style.setProperty('--layer', String(layers.layer.get(r.id) ?? 0));
    strip.append(el);
  }

  const beatAt = (clientX: number) => ((clientX - strip.getBoundingClientRect().left) / bw) * BEATS_PER_BAR;
  const q = (b: number) => Math.round(b / p.snap) * p.snap;

  strip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    strip.setPointerCapture(e.pointerId);
    const regEl = (e.target as HTMLElement).closest<HTMLElement>('.region');
    const startX = e.clientX;
    let moved = false;

    if (!regEl) {
      // Draw a new region.
      const b0 = Math.max(0, Math.floor(beatAt(e.clientX) / p.snap) * p.snap);
      const ghost = h('div', { class: `region ${regionClass(p.brush())} is-ghost` }, h('span', { class: 'region__name' }, brushName(p.brush())));
      let span = { start: b0, length: BEATS_PER_BAR };
      place(ghost, span.start, span.length);
      strip.append(ghost);
      const move = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientX - startX) < MOVE_THRESHOLD) return;
        moved = true;
        const b1 = Math.max(0, q(beatAt(ev.clientX)));
        span = b1 >= b0 ? { start: b0, length: Math.max(p.snap, b1 - b0) } : { start: b1, length: Math.max(p.snap, b0 - b1) };
        place(ghost, span.start, span.length);
      };
      const up = () => {
        strip.removeEventListener('pointermove', move);
        ghost.remove();
        const r = addRegion(p.track, p.brush(), span.start, span.length);
        p.onSelect(r.id);
      };
      strip.addEventListener('pointermove', move);
      strip.addEventListener('pointerup', up, { once: true });
      return;
    }

    const id = regEl.dataset.region!;
    const r = p.track.regions?.find((x) => x.id === id);
    if (!r) return;
    const box = regEl.getBoundingClientRect();
    const mode = e.clientX - box.left < EDGE ? 'start' : box.right - e.clientX < EDGE ? 'end' : 'move';
    let next = { start: r.start, length: r.length };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < MOVE_THRESHOLD) return;
      moved = true;
      regEl.classList.add('is-dragging');
      const d = q(beatAt(ev.clientX) - beatAt(startX));
      const end = r.start + r.length;
      if (mode === 'move') next = { start: Math.max(0, r.start + d), length: r.length };
      else if (mode === 'start') {
        const s = Math.min(end - p.snap, Math.max(0, r.start + d));
        next = { start: s, length: end - s };
      } else next = { start: r.start, length: Math.max(p.snap, r.length + d) };
      place(regEl, next.start, next.length);
    };
    const up = (ev: PointerEvent) => {
      strip.removeEventListener('pointermove', move);
      if (!moved) return p.onSelect(id);
      // Dropped over another row's strip: the region moves to that row.
      strip.hidden = true;
      const other = mode === 'move' ? document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('.track__lane') : null;
      strip.hidden = false;
      const target = other && other.dataset.track !== p.track.id ? store.project.tracks.find((tr) => tr.id === other.dataset.track) : undefined;
      store.update(() => {
        r.start = next.start;
        r.length = next.length;
        if (target) {
          p.track.regions = p.track.regions?.filter((x) => x !== r);
          (target.regions ??= []).push(r);
        }
      });
      p.onSelect(id);
    };
    strip.addEventListener('pointermove', move);
    strip.addEventListener('pointerup', up, { once: true });
  });

  // An effect chip dropped on the strip: a one-bar effect box there (dropped elsewhere on the row, it goes on the row).
  strip.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_PLUGIN)) return;
    e.preventDefault();
    e.stopPropagation();
    strip.classList.add('is-drop');
  });
  strip.addEventListener('dragleave', () => strip.classList.remove('is-drop'));
  strip.addEventListener('drop', (e) => {
    strip.classList.remove('is-drop');
    const id = e.dataTransfer?.getData(DRAG_PLUGIN);
    if (!id || !getPlugin(id)) return;
    e.preventDefault();
    e.stopPropagation();
    const b = Math.max(0, Math.floor(beatAt(e.clientX) / p.snap) * p.snap);
    p.onSelect(addRegion(p.track, `fx:${id}`, b, BEATS_PER_BAR).id);
  });

  // A time-effect chip dropped anywhere on the row: a one-bar region there.
  p.lane.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_REGION)) return;
    e.preventDefault();
    p.lane.classList.add('is-drop');
  });
  p.lane.addEventListener('dragleave', () => p.lane.classList.remove('is-drop'));
  p.lane.addEventListener('drop', (e) => {
    const type = e.dataTransfer?.getData(DRAG_REGION) as RegionType | undefined;
    p.lane.classList.remove('is-drop');
    if (!type) return;
    e.preventDefault();
    const b = Math.max(0, Math.floor(beatAt(e.clientX) / p.snap) * p.snap);
    p.onSelect(addRegion(p.track, type, b, BEATS_PER_BAR).id);
  });

  p.lane.append(strip);
  return strip;
}
