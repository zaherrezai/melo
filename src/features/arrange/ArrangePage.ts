import { h, token } from '../../components/dom';
import { Toolbar, type ToolbarGroupDef } from '../../components/Toolbar';
import { Panel } from '../../components/Panel';
import { Button } from '../../components/Button';
import { MacroSlider } from '../../components/MacroSlider';
import { PitchGroup } from '../../components/PitchGroup';
import { toast } from '../../components/Toast';
import { t } from '../../i18n';
import { engine, trackPlays } from '../../audio/engine';
import { isDrumSound } from '../../audio/instruments';
import presets from '../../audio/presets.json';
import { store, newTrack } from '../../state/store';
import { BEATS_PER_BAR, defaultEffects, uid, type Clip, type SlideMode, type TrackKind } from '../../models';
import { effectSliders } from '../studio/StudioPage';
import { ClipView } from './Clip';
import { TrackView, TRACK_COLORS, trackName } from './Track';
import { PluginSlots } from '../../components/PluginSlots';

const MIN_BARS = 16;
const MAX_ROWS = 4;
const MIN_ROWS = 2;
const DRAG_THRESHOLD = 4;
const PITCH_LIMIT = 24;

type DragSource = { kind: 'library'; patternId: string } | { kind: 'clip'; clipId: string };

export function ArrangePage(): { el: HTMLElement; dispose: () => void } {
  const toolbarHost = h('div', { class: 'page__bar' });
  const libraryHost = h('div', { class: 'library' });
  const canvasHost = h('div', { class: 'arrange__canvas', dir: 'ltr' });
  const settingsHost = h('div', { class: 'arrange__settings' });
  let playheadEl: HTMLElement | null = null;

  const project = () => store.project;
  const selectedClip = (): Clip | undefined => {
    const s = store.ui.selection;
    return s?.type === 'clip' ? project().clips.find((c) => c.id === s.id) : undefined;
  };
  const songBars = () => Math.max(MIN_BARS, ...project().clips.map((c) => c.start + c.length + 4));
  const patternName = (id: string) => project().patterns.find((p) => p.id === id)?.name ?? '';

  // ---- placement helpers ----
  function fits(trackId: string, start: number, length: number, ignoreId?: string): boolean {
    return !project().clips.some((c) => c.trackId === trackId && c.id !== ignoreId && start < c.start + c.length && c.start < start + length);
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
    store.update((p) => {
      const track = p.tracks.find((tr) => tr.id === trackId);
      // The first clip on an empty row brings the sound it was made with.
      if (track && !p.clips.some((c) => c.trackId === trackId)) track.effects = { ...pattern.effects };
      p.clips.push(clip);
    });
    store.setUi({ selection: { type: 'clip', id: clip.id } });
  }

  function moveClip(clipId: string, trackId: string, bar: number) {
    const clip = project().clips.find((c) => c.id === clipId);
    if (!clip) return;
    if (!fits(trackId, bar, clip.length, clip.id)) return toast(t('toast.noSpace'), 'error');
    store.update(() => {
      clip.trackId = trackId;
      clip.start = Math.max(0, bar);
    });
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

  function deleteClip() {
    const clip = selectedClip();
    if (!clip) return;
    store.update((p) => (p.clips = p.clips.filter((c) => c.id !== clip.id)));
    store.setUi({ selection: null });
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
    const kind = (['melody', 'bass', 'row3', 'row4'] as TrackKind[]).find((k) => !used.has(k)) ?? 'row4';
    const track = newTrack(kind, '');
    store.update((p) => p.tracks.push(track));
    store.setUi({ selection: { type: 'track', id: track.id } });
  }

  // ---- pointer drag & drop (works with mouse and touch) ----
  function startDrag(e: PointerEvent, source: DragSource, label: string, color: string, onClick?: () => void) {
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
        onClick?.();
        return;
      }
      ghost.remove();
      if (ev.type === 'pointercancel') return;
      const lane = laneAt(ev.clientX, ev.clientY);
      if (!lane) return;
      const bar = Math.floor((ev.clientX - lane.getBoundingClientRect().left) / token('--arrange-bar-width'));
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
        items: [
          { id: 'edit', icon: 'pencil', label: t('arrange.editNotes'), onClick: () => clip && editNotes(clip.patternId), disabled: !clip },
          { id: 'delete', icon: 'trash', label: t('arrange.deleteClip'), onClick: deleteClip, disabled: !clip },
        ],
      },
    ];
    toolbarHost.replaceChildren(Toolbar(groups));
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
    libraryHost.replaceChildren(
      h('div', { class: 'library__head' }, h('h2', { class: 'section-title' }, t('arrange.library')), patterns.length ? h('span', { class: 'hint' }, t('arrange.dragHint')) : null),
      patterns.length ? h('div', { class: 'library__list' }, items) : h('p', { class: 'hint' }, t('arrange.libraryEmpty')),
    );
  }

  function renderCanvas() {
    const bars = songBars();
    const sel = store.ui.selection;
    const grid = h('div', { class: 'arrange__grid', style: `grid-template-columns: var(--arrange-header-width) repeat(${bars}, var(--arrange-bar-width));` });
    grid.append(h('div', { class: 'ruler__corner' }));
    for (let b = 0; b < bars; b++) grid.append(h('div', { class: `ruler__bar${b % 4 === 0 ? ' ruler__bar--major' : ''}` }, String(b + 1)));

    project().tracks.forEach((track, index) => {
      const color = TRACK_COLORS[track.kind];
      const clips = project()
        .clips.filter((c) => c.trackId === track.id)
        .map((clip) => {
          const pattern = project().patterns.find((p) => p.id === clip.patternId);
          if (!pattern) return null;
          const view = ClipView({ name: pattern.name, color, pattern, clip, selected: sel?.type === 'clip' && sel.id === clip.id });
          view.addEventListener('pointerdown', (e) =>
            startDrag(e, { kind: 'clip', clipId: clip.id }, pattern.name, color, () => store.setUi({ selection: { type: 'clip', id: clip.id } })),
          );
          view.addEventListener('dblclick', () => editNotes(clip.patternId));
          return view;
        })
        .filter((v): v is HTMLElement => !!v);
      grid.append(
        ...TrackView({
          track,
          index,
          bars,
          selected: sel?.type === 'track' && sel.id === track.id,
          clips,
          onSelect: () => store.setUi({ selection: { type: 'track', id: track.id } }),
          onToggleMute: () => store.update(() => (track.muted = !track.muted)),
          onToggleSolo: () => store.update(() => (track.solo = !track.solo)),
          silent: !trackPlays(track, project().tracks.some((tr) => tr.solo)),
        }),
      );
    });
    playheadEl = h('div', { class: 'arrange__playhead', hidden: true, style: `grid-row: 1 / span ${project().tracks.length + 1};` });
    grid.append(playheadEl);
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
    // Nothing selected: explain how to reach clip settings, and show the whole-song effects.
    const p = project();
    settingsHost.replaceChildren(
      Panel(t('arrange.songSettings'), [
        h('p', { class: 'hint' }, t('arrange.selectHint')),
        PluginSlots((p.masterPlugins ??= []), (structural) => store.update(() => undefined, structural ? 'project' : 'sound'), 'plugins.titleSong'),
      ], { class: 'panel--settings' }),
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
    const fx = clip.effects ? effectSliders(clip.effects, soundChanged, false, true) : [];
    return Panel(
      t('arrange.clipSettings', { name: patternName(clip.patternId) }),
      [
        h(
          'div',
          { class: 'settings-cols' },
          // Drum clips cannot slide (hits have no pitch to glide between).
          isDrumSound(project().patterns.find((p) => p.id === clip.patternId)?.presetId ?? '') ? null : h('div', { class: 'stack' }, h('h3', { class: 'label' }, t('arrange.slide')), slideRow, slideLength),
          h('div', { class: 'stack' }, h('h3', { class: 'label' }, t('arrange.effectsForClip')), fxToggle, ...fx),
        ),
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
          h('div', { class: 'stack' }, ...effectSliders(track.effects, () => store.update(() => undefined, 'sound'), false, true)),
          PluginSlots((track.plugins ??= []), (structural) => store.update(() => undefined, structural ? 'project' : 'sound'), 'plugins.titleRow'),
        ),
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
    const show = playing && engine.playMode === 'song';
    playheadEl.hidden = !show;
    if (show) playheadEl.style.transform = `translateX(${(beat / BEATS_PER_BAR) * token('--arrange-bar-width')}px)`;
  });

  const el = h(
    'div',
    { class: 'page page--arrange' },
    toolbarHost,
    h('div', { class: 'page__content' }, h('section', { class: 'panel panel--flush' }, libraryHost), h('section', { class: 'panel panel--flush panel--canvas' }, canvasHost), settingsHost),
  );
  renderAll();

  return {
    el,
    dispose: () => {
      unsub();
      unsubPos();
    },
  };
}
