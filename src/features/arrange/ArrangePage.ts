import { h } from '../../components/dom';
import { Toolbar, openMenu, type ToolbarGroupDef } from '../../components/Toolbar';
import { Panel } from '../../components/Panel';
import { Button } from '../../components/Button';
import { MacroSlider } from '../../components/MacroSlider';
import { PitchGroup } from '../../components/PitchGroup';
import { toast } from '../../components/Toast';
import { t, type TextKey } from '../../i18n';
import { engine, trackPlays } from '../../audio/engine';
import { getSound, isDrumSound } from '../../audio/instruments';
import { soundName } from '../../i18n/names';
import presets from '../../audio/presets.json';
import { store, newPattern, newTrack, placeWithStudioEffects } from '../../state/store';
import { BEATS_PER_BAR, DEFAULT_SONG_BARS, MAX_ROWS, MAX_SONG_BARS, REGION_TYPES, defaultEffects, uid, type Clip, type EffectRegion, type SlideMode, type TrackKind } from '../../models';
import { RegionLane, DRAG_REGION, findRegion, regionName, regionLabel, brushName, isFxBrush, type Brush } from './RegionLane';
import { SoundShaper } from '../../components/SoundShaper';
import { IconButton } from '../../components/IconButton';
import { icon as iconSvg } from '../../components/icons';
import { ClipView } from './Clip';
import { TrackView, TRACK_COLORS, trackName } from './Track';
import { PluginSlots, DRAG_PLUGIN, addPluginSlot } from '../../components/PluginSlots';
import { getPlugin, listPlugins } from '../../audio/plugins/registry';
import { CORE_CHAIN } from '../../audio/plugins/builtin';
import type { PluginSlot } from '../../audio/plugins/types';

const MIN_ROWS = 2;
const DRAG_THRESHOLD = 4;
const PITCH_LIMIT = 24;

type DragSource = { kind: 'library'; patternId: string } | { kind: 'clip'; clipId: string };

const ZOOM_MIN = 20;
const ZOOM_MAX = 180;
/** Copied clips or effect regions (kept while switching pages). */
let clipboard: { clips: Clip[]; regions: { trackId: string; region: EffectRegion }[] } = { clips: [], regions: [] };

export function ArrangePage(): { el: HTMLElement; dispose: () => void } {
  const toolbarHost = h('div', { class: 'page__bar' });
  const libraryHost = h('div', { class: 'library' });
  const canvasHost = h('div', { class: 'arrange__canvas', dir: 'ltr' });
  const canvasBar = h('div', { class: 'canvas-bar', role: 'toolbar', 'aria-label': t('arrange.editBar') });
  const settingsHost = h('div', { class: 'arrange__settings' });
  let playheadEl: HTMLElement | null = null;

  const project = () => store.project;
  // View settings: zoom (px per bar), snap for effect regions and the playhead, and the drawing effect.
  let barW = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(localStorage.getItem('melo.arrangeZoom')) || 56));
  let snapOn = localStorage.getItem('melo.arrangeSnap') !== 'off';
  const snapBeats = () => (snapOn ? 1 : 0.25);
  // What drawing on a row's strip makes: a time effect, or an effect box ("fx:<plugin id>").
  const savedBrush = localStorage.getItem('melo.regionBrush') ?? '';
  let brush: Brush = (REGION_TYPES as string[]).includes(savedBrush) || (isFxBrush(savedBrush) && getPlugin(savedBrush.slice(3))) ? (savedBrush as Brush) : 'filterClose';
  const setBrush = (b: Brush) => {
    brush = b;
    localStorage.setItem('melo.regionBrush', b);
    renderLibrary();
    toast(t('arrange.brushPicked', { fx: brushName(b) }));
  };
  /** Clips picked together (Shift/Ctrl+click or a box drawn on empty rows). */
  const picked = new Set<string>();
  const pickedClips = () => project().clips.filter((c) => picked.has(c.id));
  const selectedClip = (): Clip | undefined => {
    const s = store.ui.selection;
    return s?.type === 'clip' ? project().clips.find((c) => c.id === s.id) : undefined;
  };
  const songBars = () => Math.min(MAX_SONG_BARS, Math.max(project().songBars ?? DEFAULT_SONG_BARS, ...project().clips.map((c) => c.start + c.length + 4)));
  const patternName = (id: string) => project().patterns.find((p) => p.id === id)?.name ?? '';

  // ---- placement helpers ----
  function fits(trackId: string, start: number, length: number, ignoreId?: string): boolean {
    return !project().clips.some((c) => c.trackId === trackId && c.id !== ignoreId && start < c.start + c.length && c.start < start + length);
  }

  function fitsIgnoring(trackId: string, start: number, length: number, ignore: Set<string>): boolean {
    return !project().clips.some((c) => c.trackId === trackId && !ignore.has(c.id) && start < c.start + c.length && c.start < start + length);
  }

  /** Nearest free start at or after the wanted bar. */
  function freeStart(trackId: string, wanted: number, length: number, ignoreId?: string): number | null {
    for (let s = Math.max(0, wanted); s < wanted + 128; s++) if (fits(trackId, s, length, ignoreId)) return s;
    return null;
  }

  function placeFromLibrary(patternId: string, trackId: string, bar: number) {
    const pattern = project().patterns.find((p) => p.id === patternId);
    if (!pattern) return;
    const start = freeStart(trackId, bar, pattern.bars);
    if (start === null) return toast(t('toast.noSpace'), 'error');
    const clip: Clip = { id: uid('c'), trackId, patternId, start, length: pattern.bars, transpose: 0, slide: { mode: 'off', length: 0.3 } };
    store.update((p) => placeWithStudioEffects(p, clip, pattern));
    store.setUi({ selection: { type: 'clip', id: clip.id } });
  }

  function moveClip(clipId: string, trackId: string, bar: number) {
    const clip = project().clips.find((c) => c.id === clipId);
    if (!clip) return;
    if (picked.has(clipId) && picked.size > 1) return moveGroup(clip, trackId, bar);
    if (!fits(trackId, bar, clip.length, clip.id)) return toast(t('toast.noSpace'), 'error');
    store.update(() => {
      clip.trackId = trackId;
      clip.start = Math.max(0, bar);
    });
  }

  /** The small menu on a clip (⋯ button or right-click). */
  function clipMenu(clip: Clip, view: HTMLElement, anchor: HTMLElement) {
    if (!picked.has(clip.id)) {
      picked.clear();
      picked.add(clip.id);
      store.setUi({ selection: { type: 'clip', id: clip.id } });
      // Selecting redraws the clips: open the menu at the new button.
      anchor = canvasHost.querySelector<HTMLElement>(`.clip[data-clip="${clip.id}"] .clip__menu`) ?? anchor;
    }
    openMenu(anchor, [
      { id: 'edit', icon: 'pencil', label: t('arrange.editNotes'), onClick: () => editNotes(clip.patternId) },
      { id: 'rename', icon: 'note', label: t('clips.name'), onClick: () => setTimeout(() => renameInline(clip.patternId)) },
      { id: 'duplicate', icon: 'duplicate', label: t('arrange.duplicateShort'), onClick: duplicate },
      { id: 'copy', icon: 'copy', label: t('arrange.copyShort'), onClick: () => void copy() },
      { id: 'delete', icon: 'trash', label: t('arrange.deleteShort'), onClick: deleteSelected },
    ]);
    void view;
  }

  /** Rename a clip right on the timeline: its name turns into a text box (Enter or leaving it saves). */
  function renameInline(patternId: string) {
    const pattern = project().patterns.find((p) => p.id === patternId);
    const nameEl = canvasHost.querySelector<HTMLElement>(`.clip[data-pattern="${patternId}"] .clip__name`);
    if (!pattern || !nameEl) return;
    const input = h('input', { class: 'clip__rename', value: pattern.name, 'aria-label': t('clips.name') }) as HTMLInputElement;
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      if (save && name && name !== pattern.name) store.update(() => (pattern.name = name));
      else renderCanvas();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    nameEl.replaceWith(input);
    input.focus();
    input.select();
  }

  /** Moves all picked clips together, by the same number of bars and rows as the one dragged. */
  function moveGroup(anchor: Clip, trackId: string, bar: number) {
    const tracks = project().tracks;
    const dBar = bar - anchor.start;
    const dRow = tracks.findIndex((tr) => tr.id === trackId) - tracks.findIndex((tr) => tr.id === anchor.trackId);
    const moves = pickedClips().map((c) => ({ c, track: tracks[tracks.findIndex((tr) => tr.id === c.trackId) + dRow], start: c.start + dBar }));
    if (moves.some((m) => !m.track || m.start < 0 || !fitsIgnoring(m.track.id, m.start, m.c.length, picked))) return toast(t('toast.noSpace'), 'error');
    store.update(() =>
      moves.forEach((m) => {
        m.c.trackId = m.track.id;
        m.c.start = m.start;
      }),
    );
  }

  // ---- copy / cut / paste / duplicate ----
  const playheadBar = () => Math.floor(engine.positionBeats / BEATS_PER_BAR);

  function copy(): boolean {
    const sel = store.ui.selection;
    if (sel?.type === 'region') {
      const f = findRegion(sel.id);
      if (!f) return false;
      clipboard = { clips: [], regions: [{ trackId: f.track.id, region: structuredClone(f.region) }] };
    } else {
      const clips = pickedClips();
      if (!clips.length) return false;
      clipboard = { clips: structuredClone(clips), regions: [] };
    }
    toast(t('toast.copied'));
    return true;
  }

  function cut() {
    if (copy()) deleteSelected();
  }

  /** Pastes at a bar (default: where the playhead is), on the same rows as the copies came from. */
  /**
   * Where a paste lands: the cell under the mouse (row + bar), else the last cell clicked or pointed at,
   * else the playhead on the copied rows.
   */
  let pointCell: { trackId: string; bar: number } | null = null;
  const cellAt = (clientX: number, clientY: number) => {
    const lane = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.track__lane');
    if (!lane?.dataset.track) return null;
    const bar = Math.max(0, Math.floor((clientX - lane.getBoundingClientRect().left) / barW));
    return { trackId: lane.dataset.track, bar };
  };
  let hoverMark: HTMLElement | null = null;
  /** A faint outline of what Paste would put there, under the mouse. */
  function showPasteMark(cell: { trackId: string; bar: number } | null) {
    hoverMark?.remove();
    hoverMark = null;
    if (!cell || (!clipboard.clips.length && !clipboard.regions.length)) return;
    const lane = canvasHost.querySelector<HTMLElement>(`.track__lane[data-track="${cell.trackId}"]`);
    if (!lane) return;
    const first = clipboard.clips.length ? Math.min(...clipboard.clips.map((c) => c.start)) : 0;
    const end = clipboard.clips.length ? Math.max(...clipboard.clips.map((c) => c.start + c.length)) : cell.bar + Math.ceil(clipboard.regions[0].region.length / BEATS_PER_BAR);
    const bars = clipboard.clips.length ? end - first : end - cell.bar;
    hoverMark = h('div', { class: 'arrange__paste-mark', style: `left:${cell.bar * barW}px;width:${Math.max(1, bars) * barW}px` });
    lane.append(hoverMark);
  }

  function paste(atBar?: number, atTrack?: string) {
    const target = atBar === undefined ? pointCell : { trackId: atTrack ?? pointCell?.trackId ?? '', bar: atBar };
    atBar = target?.bar ?? playheadBar();
    const tracks = project().tracks;
    const trackOf = (id: string) => tracks.find((tr) => tr.id === id) ?? tracks[0];
    // Rows keep their distance from each other; the top copied row lands on the target row.
    const rowShift = (() => {
      if (!target?.trackId) return 0;
      const ids = clipboard.clips.length ? clipboard.clips.map((c) => c.trackId) : clipboard.regions.map((r) => r.trackId);
      const top = Math.min(...ids.map((id) => tracks.findIndex((tr) => tr.id === id)).filter((i) => i >= 0));
      const at = tracks.findIndex((tr) => tr.id === target.trackId);
      return at >= 0 && Number.isFinite(top) ? at - top : 0;
    })();
    const shifted = (id: string) => {
      const i = tracks.findIndex((tr) => tr.id === id) + rowShift;
      return tracks[Math.max(0, Math.min(tracks.length - 1, i))]?.id ?? id;
    };
    if (clipboard.regions.length) {
      const { trackId, region } = clipboard.regions[0];
      const copy: EffectRegion = { ...structuredClone(region), id: uid('r'), start: atBar * BEATS_PER_BAR };
      const track = trackOf(shifted(trackId));
      store.update(() => (track.regions ??= []).push(copy));
      store.setUi({ selection: { type: 'region', id: copy.id } });
      return;
    }
    if (!clipboard.clips.length) return;
    const first = Math.min(...clipboard.clips.map((c) => c.start));
    const made: Clip[] = [];
    store.update((p) => {
      for (const c of clipboard.clips) {
        const track = trackOf(shifted(c.trackId));
        const start = freeStart(track.id, atBar + c.start - first, c.length);
        if (start === null) continue;
        const clip: Clip = { ...structuredClone(c), id: uid('c'), trackId: track.id, start };
        p.clips.push(clip);
        made.push(clip);
      }
    });
    if (!made.length) return toast(t('toast.noSpace'), 'error');
    picked.clear();
    made.forEach((c) => picked.add(c.id));
    store.setUi({ selection: { type: 'clip', id: made[0].id } });
  }

  /** A copy right after the picked clips (or the selected effect region). */
  function duplicate() {
    const sel = store.ui.selection;
    if (sel?.type === 'region') {
      const f = findRegion(sel.id);
      if (!f) return;
      const copy: EffectRegion = { ...f.region, id: uid('r'), start: f.region.start + f.region.length };
      store.update(() => f.track.regions!.push(copy));
      store.setUi({ selection: { type: 'region', id: copy.id } });
      return;
    }
    const clips = pickedClips();
    if (!clips.length) return;
    const saved = clipboard;
    clipboard = { clips: structuredClone(clips), regions: [] };
    paste(Math.max(...clips.map((c) => c.start + c.length)));
    clipboard = saved;
  }

  function deleteSelected() {
    const sel = store.ui.selection;
    if (sel?.type === 'region') {
      const f = findRegion(sel.id);
      if (f) store.update(() => (f.track.regions = f.track.regions!.filter((r) => r.id !== sel.id)));
      store.setUi({ selection: null });
      return;
    }
    if (!picked.size) return;
    store.update((p) => (p.clips = p.clips.filter((c) => !picked.has(c.id))));
    picked.clear();
    store.setUi({ selection: null });
  }

  function selectAll() {
    picked.clear();
    project().clips.forEach((c) => picked.add(c.id));
    const first = project().clips[0];
    store.setUi({ selection: first ? { type: 'clip', id: first.id } : null });
    renderAll();
  }

  /** Moves the picked clips left or right by one bar. */
  function nudge(dir: -1 | 1) {
    const clips = pickedClips();
    if (!clips.length || clips.some((c) => c.start + dir < 0 || !fitsIgnoring(c.trackId, c.start + dir, c.length, picked))) return;
    store.update(() => clips.forEach((c) => (c.start += dir)));
  }

  function setZoom(next: number) {
    const old = barW;
    barW = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next)));
    localStorage.setItem('melo.arrangeZoom', String(barW));
    const centre = canvasHost.scrollLeft + canvasHost.clientWidth / 2;
    renderCanvas();
    renderToolbar();
    canvasHost.scrollLeft = Math.max(0, (centre * barW) / old - canvasHost.clientWidth / 2);
  }

  function repeat(times: number) {
    const clip = selectedClip();
    if (!clip) return;
    store.update((p) => {
      let at = clip.start + clip.length;
      for (let i = 1; i < times; i++) {
        const start = freeStart(clip.trackId, at, clip.length);
        if (start === null) break;
        // Repeats share the notes; slide starts off and effects are an independent copy.
        p.clips.push({ ...clip, id: uid('c'), start, slide: { mode: 'off', length: clip.slide.length }, effects: clip.effects ? { ...clip.effects } : undefined });
        at = start + clip.length;
      }
    });
  }

  function shiftClip(dir: -1 | 1) {
    const clip = selectedClip();
    if (!clip) return;
    const next = clip.transpose + presets.pitchStep * dir;
    if (Math.abs(next) > PITCH_LIMIT) return;
    store.update(() => (clip.transpose = next));
  }


  function editNotes(patternId: string) {
    const pattern = project().patterns.find((p) => p.id === patternId);
    if (!pattern) return;
    engine.stop();
    store.update((p) => {
      p.draft = structuredClone(pattern);
      p.draftSourceId = pattern.id;
    });
    store.setUi({ tab: 'studio', selection: null });
  }

  function addRow() {
    if (project().tracks.length >= MAX_ROWS) return toast(t('arrange.maxRows'));
    const used = new Set(project().tracks.map((tr) => tr.kind));
    // Extra rows take turns with the last two colours.
    const kind = (['melody', 'bass', 'row3', 'row4'] as TrackKind[]).find((k) => !used.has(k)) ?? (project().tracks.length % 2 ? 'row3' : 'row4');
    const track = newTrack(kind, '');
    store.update((p) => p.tracks.push(track));
    store.setUi({ selection: { type: 'track', id: track.id } });
  }

  // ---- pointer drag & drop (works with mouse and touch) ----
  function startDrag(e: PointerEvent, source: DragSource, label: string, color: string, onClick?: (ev: PointerEvent) => void) {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let ghost: HTMLElement | null = null;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);

    const laneAt = (x: number, y: number): HTMLElement | null => {
      if (ghost) ghost.hidden = true;
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.track__lane') ?? null;
      if (ghost) ghost.hidden = false;
      return el;
    };
    const move = (ev: PointerEvent) => {
      if (!ghost && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
      if (!ghost) {
        ghost = h('div', { class: 'drag-ghost', style: `--clip-color: ${color}` }, label);
        document.body.append(ghost);
      }
      ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
      document.querySelectorAll('.track__lane.is-drop').forEach((l) => l.classList.remove('is-drop'));
      laneAt(ev.clientX, ev.clientY)?.classList.add('is-drop');
    };
    const up = (ev: PointerEvent) => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      document.querySelectorAll('.track__lane.is-drop').forEach((l) => l.classList.remove('is-drop'));
      if (!ghost) {
        onClick?.(ev);
        return;
      }
      ghost.remove();
      if (ev.type === 'pointercancel') return;
      const lane = laneAt(ev.clientX, ev.clientY);
      if (!lane) return;
      const bar = Math.floor((ev.clientX - lane.getBoundingClientRect().left) / barW);
      const trackId = lane.dataset.track!;
      if (source.kind === 'library') placeFromLibrary(source.patternId, trackId, bar);
      else moveClip(source.clipId, trackId, bar);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }

  // ---- rendering ----
  function renderToolbar() {
    const clip = selectedClip();
    const groups: ToolbarGroupDef[] = [
      { id: 'rows', items: [{ id: 'addRow', icon: 'plus', label: t('arrange.addRow'), showLabel: true, onClick: addRow, disabled: project().tracks.length >= MAX_ROWS }] },
      { id: 'length', low: true, content: [songLengthInput()] },
      PitchGroup(shiftClip, !clip || isDrumSound(project().patterns.find((p) => p.id === clip.patternId)?.presetId ?? '')),
      {
        id: 'repeat',
        items: [
          { id: 'x2', label: t('arrange.repeat2'), showLabel: true, onClick: () => repeat(2), disabled: !clip },
          { id: 'x4', label: t('arrange.repeat4'), showLabel: true, onClick: () => repeat(4), disabled: !clip },
        ],
      },
      {
        id: 'clip',
        low: true,
        items: [{ id: 'edit', icon: 'pencil', label: t('arrange.editNotes'), onClick: () => clip && editNotes(clip.patternId), disabled: !clip }],
      },
    ];
    toolbarHost.replaceChildren(Toolbar(groups));
    renderCanvasBar();
  }

  /** Small editing bar right above the rows: pick several, undo, copy / paste, zoom, snap. */
  let pickMode = false;
  function renderCanvasBar() {
    const something = picked.size > 0 || store.ui.selection?.type === 'region';
    const btn = (icon: string, label: string, onClick: () => void, opts: { disabled?: boolean; active?: boolean } = {}) => {
      const b = IconButton({ icon, label, onClick, disabled: opts.disabled, active: opts.active });
      b.dataset.item = icon;
      return b;
    };
    const sep = () => h('span', { class: 'canvas-bar__sep' });
    canvasBar.replaceChildren(
      btn('selectAll', pickMode ? t('arrange.pickModeOn') : t('arrange.pickMode'), () => ((pickMode = !pickMode), renderCanvasBar()), { active: pickMode }),
      h('span', { class: 'canvas-bar__count' }, picked.size > 1 ? t('arrange.pickedCount', { n: picked.size }) : ''),
      sep(),
      btn('undo', t('arrange.undo'), () => store.undo(), { disabled: !store.canUndo }),
      btn('redo', t('arrange.redo'), () => store.redo(), { disabled: !store.canRedo }),
      sep(),
      btn('copy', t('arrange.copy'), () => void copy(), { disabled: !something }),
      btn('cut', t('arrange.cut'), cut, { disabled: !something }),
      btn('paste', t('arrange.paste'), () => paste(), { disabled: !clipboard.clips.length && !clipboard.regions.length }),
      btn('duplicate', t('arrange.duplicate'), duplicate, { disabled: !something }),
      btn('trash', t('arrange.deleteSelected'), deleteSelected, { disabled: !something }),
      h('span', { class: 'canvas-bar__spacer' }),
      btn('zoomOut', t('arrange.zoomOut'), () => setZoom(barW / 1.25), { disabled: barW <= ZOOM_MIN }),
      btn('zoomIn', t('arrange.zoomIn'), () => setZoom(barW * 1.25), { disabled: barW >= ZOOM_MAX }),
      btn(
        'magnet',
        snapOn ? t('arrange.snapOn') : t('arrange.snapOff'),
        () => {
          snapOn = !snapOn;
          localStorage.setItem('melo.arrangeSnap', snapOn ? 'on' : 'off');
          renderCanvasBar();
          renderCanvas();
        },
        { active: snapOn },
      ),
    );
  }

  /** Song length in bars; the canvas never gets shorter than the last clip. */
  function songLengthInput(): HTMLElement {
    const input = h('input', { type: 'number', min: '4', max: String(MAX_SONG_BARS), step: '4', value: String(songBars()), 'aria-label': t('arrange.songLength') }) as HTMLInputElement;
    input.addEventListener('change', () => {
      const n = Math.round(Number(input.value));
      if (!Number.isFinite(n)) return;
      store.update((p) => (p.songBars = Math.max(4, Math.min(MAX_SONG_BARS, n))));
    });
    input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
    return h('label', { class: 'tb-bars', title: t('arrange.songLength') }, input, h('span', {}, t('arrange.songLengthUnit')));
  }

  // ---- clip manager ----
  let managing = false;
  let confirmDelete: string | null = null;
  const usedCount = (patternId: string) => project().clips.filter((c) => c.patternId === patternId).length;

  function duplicatePattern(id: string) {
    const src = project().patterns.find((p) => p.id === id);
    if (!src) return;
    store.update((p) => p.patterns.push({ ...structuredClone(src), id: newPattern().id, name: t('clips.copyName', { name: src.name }) }));
  }

  function deletePattern(id: string) {
    store.update((p) => {
      p.patterns = p.patterns.filter((x) => x.id !== id);
      p.clips = p.clips.filter((c) => c.patternId !== id);
      if (p.draftSourceId === id) p.draftSourceId = null; // the Studio notes stay, as a new unsaved melody
    });
    confirmDelete = null;
    store.setUi({ selection: null });
  }

  function managerList(): HTMLElement {
    const rows = project().patterns.map((pattern) => {
      const used = usedCount(pattern.id);
      const name = h('input', { class: 'input input--small', value: pattern.name, maxlength: 32, 'aria-label': t('clips.name') }) as HTMLInputElement;
      name.addEventListener('change', () => {
        const v = name.value.trim();
        if (v) store.update(() => (pattern.name = v));
        else name.value = pattern.name;
      });
      const asking = confirmDelete === pattern.id;
      return h(
        'div',
        { class: `clips__row${asking ? ' is-asking' : ''}` },
        name,
        h('span', { class: 'clips__info' }, `${pattern.bars} ${t('arrange.songLengthUnit')} · ${soundName(getSound(pattern.presetId))} · ${used ? t('clips.used', { n: used }) : t('clips.unused')}`),
        h(
          'div',
          { class: 'clips__actions' },
          asking
            ? [
                h('span', { class: 'clips__warn' }, used ? t('clips.deleteUsed', { n: used }) : t('clips.deleteSure')),
                Button({ label: t('common.delete'), icon: 'trash', variant: 'primary', onClick: () => deletePattern(pattern.id) }),
                Button({ label: t('clips.keep'), variant: 'subtle', onClick: () => ((confirmDelete = null), renderLibrary()) }),
              ]
            : [
                IconButton({ icon: 'pencil', label: t('arrange.editNotes'), onClick: () => editNotes(pattern.id) }),
                IconButton({ icon: 'copy', label: t('clips.duplicate'), onClick: () => duplicatePattern(pattern.id) }),
                IconButton({ icon: 'trash', label: t('common.delete'), onClick: () => ((confirmDelete = pattern.id), renderLibrary()) }),
              ],
        ),
      );
    });
    return h('div', { class: 'clips' }, rows);
  }

  /** Lets an effect from the effects strip be dropped on a row name or a clip. */
  function acceptEffect(el: HTMLElement, slots: () => PluginSlot[], targetName: string, select: () => void) {
    el.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes(DRAG_PLUGIN)) return;
      e.preventDefault();
      el.classList.add('is-drop');
    });
    el.addEventListener('dragleave', () => el.classList.remove('is-drop'));
    el.addEventListener('drop', (e) => {
      el.classList.remove('is-drop');
      const id = e.dataTransfer?.getData(DRAG_PLUGIN);
      const plugin = id ? getPlugin(id) : undefined;
      if (!plugin) return;
      e.preventDefault();
      e.stopPropagation(); // a clip inside a row: only the clip gets it
      store.update(() => addPluginSlot(slots(), plugin.id));
      toast(t('toast.effectAdded', { fx: t(`plugin.${plugin.name}` as TextKey), target: targetName }));
      select();
    });
  }

  /** Effects you can drag onto rows and clips (desktop); the settings panels also have "Add effect". */
  function effectsStrip(): HTMLElement {
    const core = new Set(CORE_CHAIN.map((p) => p.id));
    return h(
      'div',
      { class: 'fx-strip' },
      h('span', { class: 'sound__label' }, t('arrange.effectsStrip')),
      listPlugins('effect')
        .filter((p) => !core.has(p.id))
        .map((p) => {
          const chip = h(
            'button',
            {
              type: 'button',
              class: `chip fx-chip region-chip region--effect${brush === `fx:${p.id}` ? ' is-active' : ''}`,
              draggable: 'true',
              'aria-pressed': String(brush === `fx:${p.id}`),
              title: t('arrange.effectsHint'),
              onClick: () => setBrush(`fx:${p.id}`),
            },
            h('span', { html: iconSvg(p.icon ?? 'sliders') }),
            t(`plugin.${p.name}` as TextKey),
          );
          chip.addEventListener('dragstart', (e) => {
            e.dataTransfer?.setData(DRAG_PLUGIN, p.id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
          });
          return chip;
        }),
      h('span', { class: 'hint' }, t('arrange.effectsHint')),
    );
  }

  /** Effects over a stretch of time: pick one, then draw on the strip under a row (or drag the chip onto a row). */
  function timeEffectsStrip(): HTMLElement {
    return h(
      'div',
      { class: 'fx-strip' },
      h('span', { class: 'sound__label' }, t('arrange.timeEffects')),
      REGION_TYPES.map((type) => {
        const chip = h(
          'button',
          {
            type: 'button',
            class: `chip fx-chip region-chip region--${type}${type === brush ? ' is-active' : ''}`,
            draggable: 'true',
            'aria-pressed': String(type === brush),
            title: t('arrange.timeEffectsHint'),
            onClick: () => setBrush(type),
          },
          h('span', { class: 'region-chip__swatch' }),
          regionName(type),
        );
        chip.addEventListener('dragstart', (e) => {
          e.dataTransfer?.setData(DRAG_REGION, type);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
        });
        return chip;
      }),
      h('span', { class: 'hint' }, t('arrange.timeEffectsHint')),
    );
  }

  function renderLibrary() {
    const patterns = project().patterns;
    const items = patterns.map((pattern) => {
      const usedOn = project().clips.find((c) => c.patternId === pattern.id);
      const track = usedOn ? project().tracks.find((tr) => tr.id === usedOn.trackId) : undefined;
      const color = TRACK_COLORS[track?.kind ?? 'melody'];
      const view = ClipView({ name: pattern.name, color, pattern });
      view.addEventListener('pointerdown', (e) => startDrag(e, { kind: 'library', patternId: pattern.id }, pattern.name, color));
      view.addEventListener('dblclick', () => editNotes(pattern.id));
      return view;
    });
    const manageBtn = patterns.length
      ? Button({ label: managing ? t('clips.done') : t('clips.manage'), icon: managing ? undefined : 'sliders', variant: managing ? 'primary' : 'subtle', onClick: () => ((managing = !managing), (confirmDelete = null), renderLibrary()) })
      : null;
    libraryHost.replaceChildren(
      h(
        'div',
        { class: 'library__head' },
        h('h2', { class: 'section-title' }, t('arrange.library')),
        patterns.length && !managing ? h('span', { class: 'hint' }, t('arrange.dragHint')) : null,
        h('span', { class: 'library__spacer' }),
        manageBtn,
      ),
      !patterns.length ? h('p', { class: 'hint' }, t('arrange.libraryEmpty')) : managing ? managerList() : h('div', { class: 'library__list' }, items),
      effectsStrip(),
      timeEffectsStrip(),
    );
  }

  const beatAtX = (grid: HTMLElement, clientX: number) => (clientX - grid.getBoundingClientRect().left - grid.querySelector<HTMLElement>('.ruler__corner')!.offsetWidth) / barW * BEATS_PER_BAR;

  /** The ruler: click to move the playhead there; drag to mark a part of the song to repeat. */
  function rulerHit(bars: number): HTMLElement {
    const hit = h('div', { class: 'arrange__ruler-hit', style: `width: ${bars * barW}px`, title: t('arrange.rulerHint') });
    hit.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const grid = hit.parentElement!;
      hit.setPointerCapture(e.pointerId);
      const b0 = Math.max(0, beatAtX(grid, e.clientX));
      let dragging = false;
      const ghost = h('div', { class: 'arrange__loop is-ghost' });
      const span = (x: number) => {
        const b1 = Math.max(0, beatAtX(grid, x));
        const start = Math.floor(Math.min(b0, b1) / BEATS_PER_BAR) * BEATS_PER_BAR;
        const end = Math.ceil(Math.max(b0, b1) / BEATS_PER_BAR) * BEATS_PER_BAR;
        return { start, end: Math.max(end, start + BEATS_PER_BAR) };
      };
      const move = (ev: PointerEvent) => {
        if (!dragging && Math.abs(ev.clientX - e.clientX) < DRAG_THRESHOLD * 2) return;
        if (!dragging) grid.append(ghost);
        dragging = true;
        const sp = span(ev.clientX);
        ghost.style.left = `calc(var(--arrange-header-width) + ${(sp.start / BEATS_PER_BAR) * barW}px)`;
        ghost.style.width = `${((sp.end - sp.start) / BEATS_PER_BAR) * barW}px`;
      };
      const up = (ev: PointerEvent) => {
        hit.removeEventListener('pointermove', move);
        ghost.remove();
        if (!dragging) {
          const q = snapBeats();
          engine.seek(Math.round(b0 / q) * q);
          return;
        }
        const sp = span(ev.clientX);
        store.update((p) => {
          p.songLoop = sp;
          p.loop = true;
        });
        toast(t('toast.loopPart', { from: sp.start / BEATS_PER_BAR + 1, to: sp.end / BEATS_PER_BAR }));
      };
      hit.addEventListener('pointermove', move);
      hit.addEventListener('pointerup', up, { once: true });
    });
    return hit;
  }

  /** The marked part of the song that repeats, with a button to remove it. */
  function loopMark(): HTMLElement | string {
    const l = project().songLoop;
    if (!l) return '';
    return h(
      'div',
      { class: 'arrange__loop', style: `left: calc(var(--arrange-header-width) + ${(l.start / BEATS_PER_BAR) * barW}px); width: ${((l.end - l.start) / BEATS_PER_BAR) * barW}px` },
      h('button', { type: 'button', class: 'arrange__loop-clear', title: t('arrange.loopClear'), 'aria-label': t('arrange.loopClear'), onClick: () => store.update((p) => (p.songLoop = null)) }, '×'),
    );
  }

  /** The handle on top of the playhead: drag it to move through the song. */
  function playheadGrip(): HTMLElement {
    const grip = h('div', { class: 'arrange__playhead-grip', title: t('arrange.playheadHint') });
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      const grid = grip.closest<HTMLElement>('.arrange__grid')!;
      const move = (ev: PointerEvent) => {
        const q = snapBeats();
        engine.seek(Math.max(0, Math.round(beatAtX(grid, ev.clientX) / q) * q));
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', () => grip.removeEventListener('pointermove', move), { once: true });
    });
    return grip;
  }

  /** Press on an empty part of the rows and drag: picks every clip the box touches. A click there clears the picks. */
  function boxSelect(e: PointerEvent) {
    const lane = e.target as HTMLElement;
    if (e.button !== 0 || !lane.classList.contains('track__lane')) return;
    const grid = e.currentTarget as HTMLElement;
    const g = grid.getBoundingClientRect();
    const x0 = e.clientX - g.left;
    const y0 = e.clientY - g.top;
    const box = h('div', { class: 'arrange__box' });
    let dragging = false;
    lane.setPointerCapture(e.pointerId);
    const rect = (ev: PointerEvent) => {
      const x1 = ev.clientX - g.left;
      const y1 = ev.clientY - g.top;
      return { left: Math.min(x0, x1), top: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
    };
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_THRESHOLD) return;
      if (!dragging) grid.append(box);
      dragging = true;
      const r = rect(ev);
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    };
    const up = (ev: PointerEvent) => {
      lane.removeEventListener('pointermove', move);
      box.remove();
      if (!pickMode && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey) picked.clear();
      if (dragging) {
        const r = rect(ev);
        grid.querySelectorAll<HTMLElement>('.clip[data-clip]').forEach((el) => {
          const c = el.getBoundingClientRect();
          const cx = c.left - g.left;
          const cy = c.top - g.top;
          if (cx < r.left + r.width && cx + c.width > r.left && cy < r.top + r.height && cy + c.height > r.top) picked.add(el.dataset.clip!);
        });
      }
      const first = [...picked][0];
      store.setUi({ selection: first ? { type: 'clip', id: first } : null });
      renderAll();
    };
    lane.addEventListener('pointermove', move);
    lane.addEventListener('pointerup', up, { once: true });
  }

  function renderCanvas() {
    const bars = songBars();
    const sel = store.ui.selection;
    canvasHost.style.setProperty('--arrange-bar-width', `${barW}px`);
    const grid = h('div', { class: 'arrange__grid', style: `grid-template-columns: var(--arrange-header-width) repeat(${bars}, var(--arrange-bar-width));` });
    grid.append(h('div', { class: 'ruler__corner' }));
    const labelEvery = barW < 32 ? 4 : barW < 44 ? 2 : 1;
    for (let b = 0; b < bars; b++) grid.append(h('div', { class: `ruler__bar${b % 4 === 0 ? ' ruler__bar--major' : ''}` }, b % labelEvery === 0 ? String(b + 1) : ''));
    grid.append(rulerHit(bars));

    project().tracks.forEach((track, index) => {
      const color = TRACK_COLORS[track.kind];
      const clips = project()
        .clips.filter((c) => c.trackId === track.id)
        .map((clip) => {
          const pattern = project().patterns.find((p) => p.id === clip.patternId);
          if (!pattern) return null;
          const view = ClipView({ name: pattern.name, color, pattern, clip, selected: picked.has(clip.id) });
          view.addEventListener('pointerdown', (e) => {
            // A click on the clip that is already the only one picked opens its menu.
            const wasOnlyPick = picked.size === 1 && picked.has(clip.id);
            startDrag(e, { kind: 'clip', clipId: clip.id }, pattern.name, color, (ev) => {
              if (wasOnlyPick && !pickMode && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
                const btn = canvasHost.querySelector<HTMLElement>(`.clip[data-clip="${clip.id}"] .clip__menu`);
                if (btn) clipMenu(clip, view, btn);
                return;
              }
              if (pickMode || ev.shiftKey || ev.ctrlKey || ev.metaKey) {
                // Add to (or take out of) the picked clips.
                if (picked.has(clip.id)) picked.delete(clip.id);
                else picked.add(clip.id);
                const keep = picked.has(clip.id) ? clip.id : [...picked][0];
                store.setUi({ selection: keep ? { type: 'clip', id: keep } : null });
                renderAll();
                return;
              }
              picked.clear();
              picked.add(clip.id);
              store.setUi({ selection: { type: 'clip', id: clip.id } });
            });
          });
          view.addEventListener('dblclick', () => editNotes(clip.patternId));
          const menuBtn = h('button', { type: 'button', class: 'clip__menu', title: t('arrange.clipMenu'), 'aria-label': t('arrange.clipMenu'), html: iconSvg('more') });
          menuBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
          menuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            clipMenu(clip, view, menuBtn);
          });
          view.querySelector('.clip__head')?.append(menuBtn);
          view.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            clipMenu(clip, view, menuBtn);
          });
          acceptEffect(view, () => (clip.plugins ??= []), pattern.name, () => store.setUi({ selection: { type: 'clip', id: clip.id } }));
          return view;
        })
        .filter((v): v is HTMLElement => !!v);
      const views = TrackView({
          track,
          index,
          bars,
          selected: sel?.type === 'track' && sel.id === track.id,
          clips,
          onSelect: () => store.setUi({ selection: { type: 'track', id: track.id } }),
          onToggleMute: () => store.update(() => (track.muted = !track.muted)),
          onToggleSolo: () => store.update(() => (track.solo = !track.solo)),
          silent: !trackPlays(track, project().tracks.some((tr) => tr.solo)),
        });
      acceptEffect(views[0], () => (track.plugins ??= []), trackName(track, index), () => store.setUi({ selection: { type: 'track', id: track.id } }));
      // Dropped on an empty part of the row: the whole row gets it.
      acceptEffect(views[1], () => (track.plugins ??= []), trackName(track, index), () => store.setUi({ selection: { type: 'track', id: track.id } }));
      RegionLane({
        lane: views[1],
        track,
        barWidth: barW,
        snap: snapBeats(),
        selectedId: sel?.type === 'region' ? sel.id : null,
        brush: () => brush,
        onSelect: (id) => {
          picked.clear();
          store.setUi({ selection: { type: 'region', id } });
        },
      });
      grid.append(...views);
    });
    if (project().tracks.length < MAX_ROWS)
      grid.append(
        h('button', { type: 'button', class: 'arrange__add-row', onClick: addRow }, h('span', { html: iconSvg('plus') }), t('arrange.addRow')),
      );
    playheadEl = h('div', { class: 'arrange__playhead', hidden: true }, playheadGrip());
    grid.append(playheadEl, loopMark());
    grid.addEventListener('pointerdown', boxSelect);
    const scroll = { left: canvasHost.scrollLeft, top: canvasHost.scrollTop };
    canvasHost.replaceChildren(grid);
    canvasHost.scrollLeft = scroll.left;
    canvasHost.scrollTop = scroll.top;
  }

  let lastSelected: string | null = null;
  function renderSettings() {
    const sel = store.ui.selection;
    const key = sel ? `${sel.type}:${sel.id}` : null;
    if (key && key !== lastSelected) requestAnimationFrame(() => settingsHost.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    lastSelected = key;
    if (sel?.type === 'clip') {
      const clip = selectedClip();
      if (clip) return settingsHost.replaceChildren(clipSettings(clip));
    }
    if (sel?.type === 'track') {
      const index = project().tracks.findIndex((tr) => tr.id === sel.id);
      if (index >= 0) return settingsHost.replaceChildren(rowSettings(index));
    }
    if (sel?.type === 'region') {
      const f = findRegion(sel.id);
      if (f) return settingsHost.replaceChildren(regionSettings(f.region));
    }
    if (picked.size > 1) {
      return settingsHost.replaceChildren(Panel(t('arrange.pickedTitle', { n: picked.size }), [h('p', { class: 'hint' }, t('arrange.pickedHint'))], { class: 'panel--settings' }));
    }
    // Nothing selected: explain how to reach clip settings, and show the whole-song effects.
    const p = project();
    settingsHost.replaceChildren(
      Panel(t('arrange.songSettings'), [
        h('p', { class: 'hint' }, t('arrange.selectHint')),
        PluginSlots((p.masterPlugins ??= []), (structural) => store.update(() => undefined, structural ? 'project' : 'sound'), 'plugins.titleSong'),
      ], { class: 'panel--settings' }),
    );
  }

  function regionSettings(r: EffectRegion): HTMLElement {
    const bar = (beats: number) => +(beats / BEATS_PER_BAR + 1).toFixed(2);
    if (r.type === 'effect' && r.plugin) return boxSettings(r, bar);
    const types = h(
      'div',
      { class: 'chip-row' },
      REGION_TYPES.map((type) =>
        h(
          'button',
          { type: 'button', class: `chip region-chip region--${type}${type === r.type ? ' is-active' : ''}`, 'aria-pressed': String(type === r.type), onClick: () => store.update(() => (r.type = type)) },
          h('span', { class: 'region-chip__swatch' }),
          regionName(type),
        ),
      ),
    );
    const amount = MacroSlider({
      label: t('region.amount'),
      low: t('region.amount.low'),
      high: t('region.amount.high'),
      value: r.amount,
      onInput: (v) => (r.amount = v),
      onChange: () => store.update(() => undefined),
    });
    return Panel(
      `${t('region.title')} · ${regionName(r.type)}`,
      [
        h('p', { class: 'hint' }, t(`region.about.${r.type}` as TextKey)),
        h('p', { class: 'hint' }, t('region.where', { from: bar(r.start), len: +(r.length / BEATS_PER_BAR).toFixed(2) }), ' ', t('region.howTo')),
        types,
        amount,
        h(
          'div',
          { class: 'button-row' },
          Button({ label: t('arrange.duplicate'), icon: 'duplicate', onClick: duplicate }),
          Button({ label: t('region.delete'), icon: 'trash', onClick: deleteSelected }),
        ),
      ],
      { class: 'panel--settings' },
    );
  }

  /** An effect box: which effect, its settings (square), how much, and where it is. */
  function boxSettings(r: EffectRegion, bar: (beats: number) => number): HTMLElement {
    const core = new Set(CORE_CHAIN.map((p) => p.id));
    const kinds = h(
      'div',
      { class: 'chip-row' },
      listPlugins('effect')
        .filter((p) => !core.has(p.id))
        .map((p) =>
          h(
            'button',
            {
              type: 'button',
              class: `chip chip--small${p.id === r.plugin!.pluginId ? ' is-active' : ''}`,
              'aria-pressed': String(p.id === r.plugin!.pluginId),
              onClick: () => store.update(() => (r.plugin = { id: uid('s'), pluginId: p.id, params: {} })),
            },
            t(`plugin.${p.name}` as TextKey),
          ),
        ),
    );
    const slots = [r.plugin!];
    const amount = MacroSlider({
      label: t('region.amount'),
      low: t('region.amount.low'),
      high: t('region.amount.high'),
      value: r.amount,
      onInput: (v) => (r.amount = v),
      onChange: () => store.update(() => undefined),
    });
    return Panel(
      `${t('box.title')} · ${regionLabel(r)}`,
      [
        h('p', { class: 'hint' }, t('box.about')),
        h('p', { class: 'hint' }, t('region.where', { from: bar(r.start), len: +(r.length / BEATS_PER_BAR).toFixed(2) }), ' ', t('region.howTo')),
        kinds,
        h('div', { class: 'box-settings' }, PluginSlots(slots, (structural) => store.update(() => undefined, structural ? 'project' : 'sound'), 'box.settings', { single: true }), amount),
        h(
          'div',
          { class: 'button-row' },
          Button({ label: t('arrange.duplicate'), icon: 'duplicate', onClick: duplicate }),
          Button({ label: t('region.delete'), icon: 'trash', onClick: deleteSelected }),
        ),
      ],
      { class: 'panel--settings' },
    );
  }

  function clipSettings(clip: Clip): HTMLElement {
    const soundChanged = () => store.update(() => undefined, 'sound');
    const modes: SlideMode[] = ['off', 'in', 'out'];
    const slideRow = h(
      'div',
      { class: 'segmented', role: 'group', 'aria-label': t('arrange.slide') },
      modes.map((mode) =>
        Button({
          label: t(`arrange.slide.${mode}`),
          active: clip.slide.mode === mode,
          variant: clip.slide.mode === mode ? 'primary' : 'subtle',
          onClick: () => store.update(() => (clip.slide.mode = mode)),
        }),
      ),
    );
    const slideLength = MacroSlider({
      label: t('arrange.slide'),
      low: t('arrange.slide.short'),
      high: t('arrange.slide.long'),
      value: clip.slide.length,
      disabled: clip.slide.mode === 'off',
      onInput: (v) => (clip.slide.length = v),
      onChange: () => store.update(() => undefined),
    });
    const own = !!clip.effects;
    const fxToggle = h(
      'div',
      { class: 'segmented', role: 'group', 'aria-label': t('arrange.effectsForClip') },
      Button({ label: t('arrange.sameAsRow'), active: !own, variant: !own ? 'primary' : 'subtle', onClick: () => store.update(() => (clip.effects = undefined)) }),
      Button({
        label: t('arrange.ownEffects'),
        active: own,
        variant: own ? 'primary' : 'subtle',
        onClick: () => {
          if (own) return;
          const track = project().tracks.find((tr) => tr.id === clip.trackId);
          store.update(() => (clip.effects = { ...(track?.effects ?? defaultEffects()) }));
        },
      }),
    );
    const fx = clip.effects ? [SoundShaper({ effects: clip.effects, onChange: soundChanged })] : [];
    const volume = MacroSlider({
      label: t('arrange.clipVolume'),
      low: t('volume.quiet'),
      high: t('volume.loud'),
      value: clip.volume ?? 0,
      min: -24,
      max: 6,
      step: 1,
      showValue: true,
      onInput: (v) => (clip.volume = v),
      onChange: () => store.update(() => undefined),
    });
    return Panel(
      t('arrange.clipSettings', { name: patternName(clip.patternId) }),
      [
        h(
          'div',
          { class: 'settings-cols' },
          // Drum clips cannot slide (hits have no pitch to glide between).
          isDrumSound(project().patterns.find((p) => p.id === clip.patternId)?.presetId ?? '') ? null : h('div', { class: 'stack' }, h('h3', { class: 'label' }, t('arrange.slide')), slideRow, slideLength),
          h('div', { class: 'stack' }, volume),
        ),
        h('div', { class: 'stack' }, h('h3', { class: 'label' }, t('arrange.effectsForClip')), fxToggle, ...fx),
        PluginSlots((clip.plugins ??= []), (structural) => store.update(() => undefined, structural ? 'project' : 'sound'), 'plugins.titleClip'),
      ],
      {
        class: 'panel--settings',
        actions: [Button({ label: t('arrange.editNotes'), icon: 'pencil', variant: 'subtle', onClick: () => editNotes(clip.patternId) })],
      },
    );
  }

  function rowSettings(index: number): HTMLElement {
    const track = project().tracks[index];
    const name = trackName(track, index);
    const nameInput = h('input', { class: 'input', value: name, 'aria-label': t('arrange.rowName'), maxlength: 24 });
    nameInput.addEventListener('change', () => store.update(() => (track.name = nameInput.value.trim())));
    const canDelete = project().tracks.length > MIN_ROWS;
    return Panel(
      t('arrange.rowSettings', { name }),
      [
        h(
          'div',
          { class: 'settings-cols' },
          h('div', { class: 'stack' }, h('label', { class: 'label' }, t('arrange.rowName')), nameInput),
          h(
            'div',
            { class: 'stack' },
            MacroSlider({
              label: t('arrange.rowVolume'),
              low: t('volume.quiet'),
              high: t('volume.loud'),
              value: track.volume ?? 0,
              min: -30,
              max: 6,
              step: 1,
              showValue: true,
              onInput: (v) => {
                track.volume = v;
                store.update(() => undefined, 'sound');
              },
            }),
          ),
        ),
        SoundShaper({
          effects: track.effects,
          plugins: (track.plugins ??= []),
          pluginsTitle: 'plugins.titleRow',
          onChange: (structural) => store.update(() => undefined, structural ? 'project' : 'sound'),
        }),
      ],
      {
        class: 'panel--settings',
        actions: [
          Button({
            label: t('arrange.deleteRow'),
            icon: 'trash',
            variant: 'subtle',
            disabled: !canDelete,
            title: canDelete ? undefined : t('arrange.minRows'),
            onClick: () => {
              store.update((p) => {
                p.tracks = p.tracks.filter((tr) => tr.id !== track.id);
                p.clips = p.clips.filter((c) => c.trackId !== track.id);
              });
              store.setUi({ selection: null });
            },
          }),
        ],
      },
    );
  }

  function renderAll() {
    // Keep the picked clips in step with the selection made elsewhere (and with deleted clips).
    const sel = store.ui.selection;
    for (const id of picked) if (!project().clips.some((c) => c.id === id)) picked.delete(id);
    if (sel?.type === 'clip' && !picked.has(sel.id)) {
      picked.clear();
      picked.add(sel.id);
    }
    if (sel?.type !== 'clip' && picked.size === 1) picked.clear();
    renderToolbar();
    renderLibrary();
    renderCanvas();
    renderSettings();
  }

  const unsub = store.subscribe((_s, kind) => {
    if (kind === 'sound') {
      renderCanvas(); // effect dot may change
      return;
    }
    renderAll();
  });

  const unsubPos = engine.onPosition((beat, playing) => {
    if (!playheadEl) return;
    const show = engine.playMode === 'song' || !playing;
    playheadEl.hidden = !show;
    if (show) playheadEl.style.transform = `translateX(${(beat / BEATS_PER_BAR) * barW}px)`;
  });

  // Keyboard: copy / cut / paste / duplicate / select all / delete / move, Home = back to the start.
  // The cell under the mouse is where Paste goes (and a faint outline shows it).
  canvasHost.addEventListener('pointermove', (e) => {
    const cell = cellAt(e.clientX, e.clientY);
    if (!cell) return showPasteMark(null);
    if (cell.trackId !== pointCell?.trackId || cell.bar !== pointCell?.bar || !hoverMark?.isConnected) {
      pointCell = cell;
      showPasteMark(cell);
    }
  });
  canvasHost.addEventListener('pointerleave', () => showPasteMark(null));
  // Right-click on an empty part of a row: Paste here.
  canvasHost.addEventListener('contextmenu', (e) => {
    if ((e.target as HTMLElement).closest('.clip, .region')) return;
    const cell = cellAt(e.clientX, e.clientY);
    if (!cell) return;
    e.preventDefault();
    pointCell = cell;
    const anchor = h('span', { class: 'menu-anchor', style: `position:fixed;left:${e.clientX}px;top:${e.clientY}px;width:1px;height:1px` });
    document.body.append(anchor);
    const has = clipboard.clips.length > 0 || clipboard.regions.length > 0;
    openMenu(anchor, [{ id: 'paste', icon: 'paste', label: t('arrange.pasteHere'), disabled: !has, onClick: () => paste(cell.bar, cell.trackId) }]);
    setTimeout(() => anchor.remove(), 0);
  });

  const onKey = (e: KeyboardEvent) => {
    if (store.ui.tab !== 'arrange' || (e.target as HTMLElement).closest('input, select, textarea, [contenteditable]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const run = (fn: () => void) => {
      e.preventDefault();
      fn();
    };
    if (mod && key === 'z' && !e.shiftKey) run(() => store.undo());
    else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) run(() => store.redo());
    else if (mod && key === 'c') run(() => void copy());
    else if (mod && key === 'x') run(cut);
    else if (mod && key === 'v') run(() => paste());
    else if (mod && key === 'd') run(duplicate);
    else if (mod && key === 'a') run(selectAll);
    else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) run(deleteSelected);
    else if (!mod && e.key === 'Home') run(() => engine.backToStart());
    else if (!mod && e.key === 'ArrowLeft' && picked.size) run(() => nudge(-1));
    else if (!mod && e.key === 'ArrowRight' && picked.size) run(() => nudge(1));
    else if (e.key === 'Escape') {
      picked.clear();
      store.setUi({ selection: null });
    }
  };
  window.addEventListener('keydown', onKey);

  const el = h(
    'div',
    { class: 'page page--arrange' },
    toolbarHost,
    h('div', { class: 'page__content' }, h('section', { class: 'panel panel--flush' }, libraryHost), h('section', { class: 'panel panel--flush panel--canvas' }, canvasBar, canvasHost), settingsHost),
  );
  renderAll();

  return {
    el,
    dispose: () => {
      unsub();
      unsubPos();
      window.removeEventListener('keydown', onKey);
    },
  };
}
