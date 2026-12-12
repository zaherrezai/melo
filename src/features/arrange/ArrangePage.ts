import { h, token } from '../../components/dom';
import { Toolbar, type ToolbarGroupDef } from '../../components/Toolbar';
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
import { BEATS_PER_BAR, DEFAULT_SONG_BARS, MAX_ROWS, MAX_SONG_BARS, defaultEffects, uid, type Clip, type SlideMode, type TrackKind } from '../../models';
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
  const songBars = () => Math.min(MAX_SONG_BARS, Math.max(project().songBars ?? DEFAULT_SONG_BARS, ...project().clips.map((c) => c.start + c.length + 4)));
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
    store.update((p) => placeWithStudioEffects(p, clip, pattern));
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
    // Extra rows take turns with the last two colours.
    const kind = (['melody', 'bass', 'row3', 'row4'] as TrackKind[]).find((k) => !used.has(k)) ?? (project().tracks.length % 2 ? 'row3' : 'row4');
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
        items: [
          { id: 'edit', icon: 'pencil', label: t('arrange.editNotes'), onClick: () => clip && editNotes(clip.patternId), disabled: !clip },
          { id: 'delete', icon: 'trash', label: t('arrange.deleteClip'), onClick: deleteClip, disabled: !clip },
        ],
      },
    ];
    toolbarHost.replaceChildren(Toolbar(groups));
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
          const chip = h('span', { class: 'chip fx-chip', draggable: 'true', title: t('arrange.effectsHint') }, h('span', { html: iconSvg(p.icon ?? 'sliders') }), t(`plugin.${p.name}` as TextKey));
          chip.addEventListener('dragstart', (e) => {
            e.dataTransfer?.setData(DRAG_PLUGIN, p.id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
          });
          return chip;
        }),
      h('span', { class: 'hint' }, t('arrange.effectsHint')),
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
      grid.append(...views);
    });
    if (project().tracks.length < MAX_ROWS)
      grid.append(
        h('button', { type: 'button', class: 'arrange__add-row', onClick: addRow }, h('span', { html: iconSvg('plus') }), t('arrange.addRow')),
      );
    playheadEl = h('div', { class: 'arrange__playhead', hidden: true });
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
