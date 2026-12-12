import { h, token } from '../../components/dom';
import { Toolbar, type ToolbarGroupDef } from '../../components/Toolbar';
import { Panel } from '../../components/Panel';
import { PresetCard } from '../../components/PresetCard';
import { PitchGroup } from '../../components/PitchGroup';
import { toast } from '../../components/Toast';
import { t, type TextKey } from '../../i18n';
import { engine, type Audition } from '../../audio/engine';
import { isDrumSound, getSound, listSounds, soundParamsFor, soundParamValue, synthParamsFor, SOUND_CATEGORIES, type SoundCategory } from '../../audio/instruments';
import { isPresetActive, presetsFor } from '../../audio/soundPresets';
import { onPacksChanged } from '../../audio/packs';
import { categoryName, soundName, soundPresetName } from '../../i18n/names';
import { icon as iconSvg } from '../../components/icons';
import presets from '../../audio/presets.json';
import { micErrorStatus, micStatus, startRecording, type MicStatus, type Recording } from '../../detection/recorder';
import { MicNotice } from '../../components/MicNotice';
import { defaultDetectSettings, type DetectMode, type DetectSettings } from '../../detection/settings';
import { DetectTuner } from './DetectTuner';
import { MAX_SONG_SECONDS } from '../../detection/limits';
import { SoundShaper } from '../../components/SoundShaper';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { store, newPattern } from '../../state/store';
import { BEATS_PER_BAR, MAX_BARS, MAX_ROWS, uid, type Clip, type Note, type Pattern } from '../../models';
import { PianoRoll, type LoopRange, type PianoRollHandle } from './PianoRoll';
import { BeatGrid } from './BeatGrid';
import { DRUM_GROUPS, DRUM_KEYS, DRUM_LANES, drumSetting, shownLanes, variantIds, neutralDrumEffects, type DrumGroup, type DrumKitOptions } from '../../audio/drums';
import { VSlider } from '../../components/VSlider';
import { fromUnit, toUnit, type PluginParam } from '../../audio/plugins/types';
import { BEATS, type Beat } from '../../audio/beats';
import { newTrack, placeWithStudioEffects } from '../../state/store';
import { trackName } from '../arrange/Track';
import { AdvancedPanel } from '../../components/AdvancedPanel';

/** Lowest / highest key the piano roll can show (the user picks a range inside these). */
const LOW_CHOICES = [12, 24, 36, 48, 60]; // C0..C4
const HIGH_CHOICES = [72, 84, 96, 108]; // C5..C8
const RANGE_KEY = 'melo.rollRange';
const HEIGHT_KEY = 'melo.rollHeight';

function loadRange(): { low: number; high: number } {
  try {
    const r = JSON.parse(localStorage.getItem(RANGE_KEY) ?? '') as { low: number; high: number };
    if (LOW_CHOICES.includes(r.low) && HIGH_CHOICES.includes(r.high)) return r;
  } catch {
    /* nothing saved */
  }
  return { low: 36, high: 84 }; // C2..C6
}
const noteName = (m: number) => `C${Math.floor(m / 12) - 1}`;
const MAX_RECORD_SECONDS = 30;
const GRID = 0.25;
const UNDO_LIMIT = 50;

/** Computer keys -> semitones above the current base note (physical key positions, so QWERTZ works too). */
const KEY_SEMITONES: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9,
  KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
};

/** Zoom steps: width of one beat, height of one note row, size of one drum step (px). */
const ZOOM_X = [24, 32, 48, 64, 96, 128];
const ZOOM_Y = [10, 12, 16, 20, 24, 28];
const BEAT_STEP = [16, 20, 26, 32, 40, 48];
const ZOOM_KEY = 'melo.zoom';
type Zoom = { x: number; y: number };

function loadZoom(): Zoom {
  try {
    const z = JSON.parse(localStorage.getItem(ZOOM_KEY) ?? '') as Zoom;
    const ok = (i: unknown, list: number[]) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < list.length;
    if (ok(z.x, ZOOM_X) && ok(z.y, ZOOM_Y)) return z;
  } catch {
    /* no saved zoom */
  }
  return { x: 2, y: 2 }; // the sizes in tokens.css
}

function applyZoom(z: Zoom) {
  const root = document.documentElement.style;
  root.setProperty('--roll-beat-width', `${ZOOM_X[z.x]}px`);
  root.setProperty('--roll-row-height', `${ZOOM_Y[z.y]}px`);
  root.setProperty('--beat-step-size', `${BEAT_STEP[z.x]}px`);
  try {
    localStorage.setItem(ZOOM_KEY, JSON.stringify(z));
  } catch {
    /* storage blocked: zoom still works for this visit */
  }
}

/** What "Listen in a loop" plays with the Studio sound. */
type ListenSource = 'whole' | 'marked' | 'oneNote' | 'chord' | 'arp' | 'bassLine' | 'beat' | 'hit';
const MELODY_SOURCES: ListenSource[] = ['whole', 'marked', 'oneNote', 'chord', 'arp', 'bassLine'];
const DRUM_SOURCES: ListenSource[] = ['whole', 'hit', 'beat'];
type PhraseNote = Audition['notes'][number];
const phrase = (root: number, steps: [number, number, number][]): PhraseNote[] =>
  steps.map(([semi, start, duration]) => ({ pitch: root + semi, start, duration, velocity: 0.8 }));
/** Short test phrases (semitones above the root, start, length in beats); each one is one bar long. */
const PHRASES: Record<'oneNote' | 'chord' | 'arp' | 'bassLine', [number, number, number][]> = {
  oneNote: [[0, 0, 2]],
  chord: [[0, 0, 3], [4, 0, 3], [7, 0, 3]],
  arp: [[0, 0, 0.5], [4, 0.5, 0.5], [7, 1, 0.5], [12, 1.5, 0.5], [7, 2, 0.5], [4, 2.5, 0.5], [0, 3, 1]],
  bassLine: [[0, 0, 0.75], [0, 0.75, 0.25], [12, 1, 0.5], [0, 1.5, 0.5], [7, 2, 0.75], [5, 2.75, 0.25], [7, 3, 1]],
};

/** One bar of a ready-made beat as drum hits, starting at `fromBeat`. */
function beatNotes(beat: Beat, bar: number): Note[] {
  const stepsPerBar = BEATS_PER_BAR / GRID;
  const out: Note[] = [];
  for (const lane of DRUM_LANES) {
    const steps = beat.lanes[lane.id];
    if (!steps) continue;
    [...steps].forEach((c, i) => {
      if (c === '.' || i >= stepsPerBar) return;
      out.push({ id: uid('n'), pitch: lane.pitch, start: (bar * stepsPerBar + i) * GRID, duration: GRID, velocity: c === 'o' ? 0.45 : 0.9 });
    });
  }
  return out;
}

type RecState = { kind: 'idle' } | { kind: 'recording'; rec: Recording; startedAt: number } | { kind: 'detecting'; pct: number };
type Snapshot = { notes: Note[]; bars: number };
type IconButtonDef = Parameters<typeof IconButton>[0];

export function StudioPage(): { el: HTMLElement; dispose: () => void } {
  let rec: RecState = { kind: 'idle' };
  type BeatTake = { pitch?: number; anchor?: number };
  const draft = () => store.project.draft;
  const totalBeats = () => draft().bars * BEATS_PER_BAR;
  const drums = () => isDrumSound(draft().presetId);
  const notesEnd = () => Math.max(0, ...draft().notes.map((n) => n.start + n.duration));

  // ---- undo ----
  const snap = (): Snapshot => structuredClone({ notes: draft().notes, bars: draft().bars });
  const undoStack: Snapshot[] = [];
  let lastSnap = snap();
  /** Every change to the notes goes through here, so it can be undone. */
  function commit(mutate?: () => void) {
    undoStack.push(lastSnap);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    store.update(() => mutate?.());
    lastSnap = snap();
  }
  function undo() {
    const prev = undoStack.pop();
    if (!prev) return;
    store.update(() => Object.assign(draft(), prev));
    lastSnap = snap();
    cursor = notesEnd();
    renderCursor();
  }

  // ---- playing with piano keys / computer keys, written onto the grid ----
  let cursor = notesEnd(); // where the next played note goes when not playing back
  let baseNote = 60; // computer key "A" plays this note
  const held = new Map<number, { note: Note | null; t0: number }>();

  function keyDown(m: number) {
    void engine.noteOn(draft().presetId, m);
    if (held.has(m)) return;
    if (!store.ui.writeKeys) {
      held.set(m, { note: null, t0: performance.now() });
      editor().setActive(new Set(held.keys()));
      return;
    }
    const d = draft();
    const live = engine.isPlaying && engine.playMode === 'pattern';
    const start = live ? (Math.round(engine.positionBeats / GRID) * GRID) % totalBeats() : cursor;
    if (start >= MAX_BARS * BEATS_PER_BAR) return;
    if (start >= totalBeats()) d.bars = Math.min(MAX_BARS, Math.floor(start / BEATS_PER_BAR) + 1);
    if (drums() && d.notes.some((n) => n.pitch === m && Math.abs(n.start - start) < 1e-6)) {
      held.set(m, { note: null, t0: performance.now() });
      return;
    }
    undoStack.push(lastSnap);
    const note: Note = { id: uid('n'), pitch: m, start, duration: GRID, velocity: 0.8 };
    d.notes.push(note);
    held.set(m, { note, t0: performance.now() });
    editor().render();
    editor().setActive(new Set(held.keys()));
  }

  function keyUp(m: number) {
    engine.noteOff(draft().presetId, m);
    const hold = held.get(m);
    held.delete(m);
    editor().setActive(new Set(held.keys()));
    if (!hold?.note) return;
    const d = draft();
    const beats = ((performance.now() - hold.t0) / 1000) * (store.project.tempo / 60);
    let dur = drums() ? GRID : Math.max(GRID, Math.round(beats / GRID) * GRID); // a drum hit is always one step
    const end = hold.note.start + dur;
    if (end > totalBeats()) d.bars = Math.min(MAX_BARS, Math.ceil(end / BEATS_PER_BAR));
    dur = Math.min(dur, totalBeats() - hold.note.start);
    hold.note.duration = dur;
    if (!(engine.isPlaying && engine.playMode === 'pattern')) cursor = Math.max(cursor, hold.note.start + dur);
    store.update(() => undefined);
    lastSnap = snap();
  }

  const typing = (e: KeyboardEvent) => !!(e.target as HTMLElement).closest?.('input, select, textarea');
  const onKeyboard = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    if (drums()) {
      const pitch = DRUM_KEYS[e.code];
      if (pitch === undefined) return;
      e.preventDefault();
      if (e.type === 'keydown' && !e.repeat) keyDown(pitch);
      else if (e.type === 'keyup') keyUp(pitch);
      return;
    }
    if (e.code === 'KeyZ' || e.code === 'KeyX') {
      if (e.type === 'keydown' && !e.repeat) {
        baseNote = Math.max(rollLow, Math.min(rollHigh - 12, baseNote + (e.code === 'KeyX' ? 12 : -12)));
        renderHint();
      }
      return;
    }
    const semi = KEY_SEMITONES[e.code];
    if (semi === undefined) return;
    e.preventDefault();
    const m = baseNote + semi;
    if (m > rollHigh) return;
    if (e.type === 'keydown' && !e.repeat) keyDown(m);
    else if (e.type === 'keyup') keyUp(m);
  };
  const onUndoKey = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !typing(e)) {
      e.preventDefault();
      undo();
    }
  };
  window.addEventListener('keydown', onKeyboard);
  window.addEventListener('keyup', onKeyboard);
  window.addEventListener('keydown', onUndoKey);

  // ---- zoom, key range, height and the marked loop part ----
  let { low: rollLow, high: rollHigh } = loadRange();
  let rollHeight = Number(localStorage.getItem(HEIGHT_KEY)) || 0; // 0 = the default height
  let zoom = loadZoom();
  applyZoom(zoom);
  let loopRange: LoopRange | null = null;
  let listenSource: ListenSource = 'whole';

  const makeRoll = (): PianoRollHandle =>
    PianoRoll({
      low: rollLow,
      high: rollHigh,
      getPattern: draft,
      getTool: () => store.ui.tool,
      onPreview: (m) => void engine.playNote(draft().presetId, m, 0.5),
      onCommit: () => commit(growToNotes),
      onKeyDown: keyDown,
      onKeyUp: keyUp,
      getLoop: () => loopRange,
      onLoopChange: (range) => {
        loopRange = range;
        // Marking a part means "listen to this part"; clearing it goes back to the whole clip.
        if (range) listenSource = 'marked';
        else if (listenSource === 'marked') listenSource = 'whole';
        renderPalette();
        relisten();
      },
    });
  let roll = makeRoll();

  /** Drawing in the empty bar after the clip makes the clip longer. */
  function growToNotes() {
    const end = notesEnd();
    if (end > totalBeats()) draft().bars = Math.min(MAX_BARS, Math.ceil(end / BEATS_PER_BAR));
  }

  function setRange(low: number, high: number) {
    rollLow = low;
    rollHigh = high;
    try {
      localStorage.setItem(RANGE_KEY, JSON.stringify({ low, high }));
    } catch {
      /* storage blocked */
    }
    baseNote = Math.max(rollLow, Math.min(rollHigh - 12, baseNote));
    if (draft().notes.some((n) => n.pitch < low || n.pitch > high)) toast(t('studio.notesHidden'));
    roll = makeRoll();
    renderEditorPanel(true);
  }

  const scrollerOf = () => roll.el.querySelector<HTMLElement>('.roll__scroll');
  function setRollHeight(px: number) {
    rollHeight = Math.max(120, Math.round(px));
    const sc = scrollerOf();
    if (sc) sc.style.height = `${rollHeight}px`;
    try {
      localStorage.setItem(HEIGHT_KEY, String(rollHeight));
    } catch {
      /* storage blocked */
    }
  }
  /** Tall enough to show every key of the chosen range at once. */
  function fitAllKeys() {
    const sc = scrollerOf();
    const grid = roll.el.querySelector('.roll__grid');
    if (!sc || !grid) return;
    const ruler = token('--roll-ruler-height');
    const bar = sc.offsetHeight - sc.clientHeight; // horizontal scrollbar
    setRollHeight(Number(grid.getAttribute('height')) + ruler + bar + 2);
  }

  /** A grip under the roll: drag it to make the roll taller or shorter. */
  function heightGrip(): HTMLElement {
    const grip = h('div', { class: 'roll__grip', role: 'separator', 'aria-orientation': 'horizontal', title: t('studio.dragHeight') }, h('span'));
    let from: { y: number; h: number } | null = null;
    grip.addEventListener('pointerdown', (e) => {
      const sc = scrollerOf();
      if (!sc) return;
      grip.setPointerCapture(e.pointerId);
      from = { y: e.clientY, h: sc.offsetHeight };
    });
    grip.addEventListener('pointermove', (e) => from && setRollHeight(from.h + e.clientY - from.y));
    const end = () => (from = null);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    grip.addEventListener('dblclick', fitAllKeys);
    return grip;
  }

  function setZoom(next: Zoom) {
    zoom = { x: Math.max(0, Math.min(ZOOM_X.length - 1, next.x)), y: Math.max(0, Math.min(ZOOM_Y.length - 1, next.y)) };
    applyZoom(zoom);
    if (!drums()) roll = makeRoll(); // the piano roll reads its sizes when it is made
    renderEditorPanel(true);
  }

  // ---- drum settings (per clip: which sound each drum uses, its volume, pitch and length) ----
  let pickerOpen = false; // the "Add drum" list
  const kitOptions = () => getSound(draft().presetId).options as DrumKitOptions | undefined;
  const lanesNow = () => shownLanes(draft().drumLanes, kitOptions(), new Set(draft().notes.map((n) => n.pitch)));
  let drumLaneId: string | null = null;
  const beatGrid = BeatGrid({
    getPattern: () => draft(),
    onPreview: (m) => void engine.playNote(draft().presetId, m, 0.25),
    onCommit: () => commit(),
    getLanes: lanesNow,
    onAddDrum: () => {
      pickerOpen = !pickerOpen;
      renderDrumMix();
    },
    onRemoveLane: (id) => {
      const lane = DRUM_LANES.find((l) => l.id === id);
      if (!lane) return;
      store.update(() => {
        const d = draft();
        d.drumLanes = lanesNow().map((l) => l.id).filter((x) => x !== id);
        d.notes = d.notes.filter((n) => n.pitch !== lane.pitch);
      });
      if (drumLaneId === id) drumLaneId = null;
      toast(t('drums.removed', { drum: t(`drum.${id}` as TextKey) }));
    },
    getSelectedLane: () => drumLaneId,
    onSelectLane: (id) => {
      drumLaneId = drumLaneId === id ? null : id;
      beatGrid.render();
      renderDrumMix();
      renderPalette();
    },
  });
  const drumMixHost = h('div', { class: 'drum-mix' });

  function renderDrumMix() {
    const kit = kitOptions();
    const more = Button({
      label: t('drums.add'),
      icon: pickerOpen ? 'minus' : 'plus',
      variant: pickerOpen ? 'primary' : 'subtle',
      onClick: () => {
        pickerOpen = !pickerOpen;
        renderDrumMix();
      },
    });
    // The "Add drum" list floats over the page (it never pushes the panels below it around).
    showPicker(pickerOpen ? drumPicker(kit) : null);
    const lane = DRUM_LANES.find((l) => l.id === drumLaneId);
    if (!lane) {
      drumMixHost.replaceChildren(h('div', { class: 'drum-mix__head' }, h('span', { class: 'hint' }, t('drums.pickHint')), h('span', { class: 'library__spacer' }), more));
      return;
    }
    const key = (k: string) => `drum.${lane.id}.${k}`;
    const cur = drumSetting(kit, draft().soundParams, lane.id);
    const play = () => void engine.playNote(draft().presetId, lane.pitch, 0.25);
    const ids = variantIds(lane.id);
    const select = h(
      'select',
      { class: 'zoom__select', 'aria-label': t('drums.sound') },
      ids.map((id) => h('option', { value: id, selected: id === cur.variant }, t(`drumSound.${id}` as TextKey))),
    ) as HTMLSelectElement;
    select.addEventListener('change', () => {
      const sp = (draft().soundParams ??= {});
      sp[key('sound')] = ids.indexOf(select.value);
      store.update(() => undefined, 'sound');
      setTimeout(play, 50);
    });
    // Volume, pitch, length and swing are columns in "How it sounds" (one row with the pads and effects).
    drumMixHost.replaceChildren(
      h(
        'div',
        { class: 'drum-mix__head' },
        h('strong', {}, t(`drum.${lane.id}` as TextKey)),
        ids.length > 1 ? h('label', { class: 'drum-mix__sound' }, t('drums.sound'), select) : null,
        IconButton({ icon: 'play', label: t('drums.try'), onClick: play }),
        h('span', { class: 'library__spacer' }),
        more,
      ),
    );
  }

  /** A drum row's own settings as upright columns: volume, pitch, swing (whole beat); length goes under Shape "More". */
  function drumColumns(laneId: string) {
    const key = (k: string) => `drum.${laneId}.${k}`;
    const p = (id: string, min: number, max: number, def: number, step?: number) => ({ id, name: id, min, max, default: def, step });
    const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}`;
    return {
      cols: [
        { key: 'drumVol', params: [p('vol', -24, 6, 0, 1)], label: t('drums.volume'), word: t('volume.loud'), hint: t('drums.volume'), format: (v: number) => `${signed(v)} dB` },
        { key: 'drumTune', params: [p('tune', -24, 24, 0, 1)], label: t('drums.pitch'), word: `${t('pitch.lower')} / ${t('pitch.higher')}`, hint: t('drums.pitch'), format: signed },
        { key: 'drumSwing', params: [p('swing', 0, 0.6, 0, 0.05)], label: t('drums.swing'), word: t('drums.swung'), hint: `${t('drums.swing')}: ${t('drums.straight')} ↔ ${t('drums.swung')}`, format: (v: number) => `${Math.round((v / 0.6) * 100)}%` },
      ],
      get: (id: string) => (id === 'swing' ? draft().swing ?? 0 : draft().soundParams?.[key(id)] ?? 0),
      set: (id: string, v: number | undefined) => {
        if (id === 'swing') return void (draft().swing = v || undefined);
        const sp = (draft().soundParams ??= {});
        if (v === undefined || v === 0) delete sp[key(id)];
        else sp[key(id)] = v;
        if (!Object.keys(sp).length) delete draft().soundParams;
      },
      onChange: (live: boolean) => {
        store.update(() => undefined, 'sound');
        if (!live && !engine.isListening) void engine.playNote(draft().presetId, DRUM_LANES.find((l) => l.id === laneId)!.pitch, 0.25);
      },
    };
  }

  /** Shape "More" for a drum: how long it rings. */
  function drumLength(laneId: string): HTMLElement[] {
    const k = `drum.${laneId}.decay`;
    const param = { id: 'decay', name: 'Length', min: 0.15, max: 4, default: 1, unit: '', curve: 'exp' } as PluginParam;
    const txt = (v: number) => `${v.toFixed(2)}×`;
    const get = () => draft().soundParams?.[k] ?? 1;
    const s = VSlider({
      label: t('drums.length'),
      title: `${t('drums.length')}: ${t('drums.short')} ↔ ${t('drums.long')}`,
      value: toUnit(param, get()),
      text: txt(get()),
      onInput: (u) => {
        const v = fromUnit(param, u);
        (draft().soundParams ??= {})[k] = v;
        store.update(() => undefined, 'sound');
        return txt(v);
      },
      onChange: () => !engine.isListening && void engine.playNote(draft().presetId, DRUM_LANES.find((l) => l.id === laneId)!.pitch, 0.25),
      onReset: () => {
        delete draft().soundParams?.[k];
        store.update(() => undefined, 'sound');
        return { value: toUnit(param, 1), text: txt(1) };
      },
    });
    return [s.el];
  }

  /**
   * "Add drum": one group at a time (tabs), each drum once (Kick and Kick 2 share one card), its sounds split into
   * recordings and electronic ones. A click on a sound plays it and puts it on that drum's row (the picked one, else
   * the first in the beat, else a new row); "+ Another" adds a second row of the same drum.
   */
  let pickerGroup: DrumGroup = (DRUM_GROUPS as string[]).includes(localStorage.getItem('melo.drumPickerGroup') ?? '') ? (localStorage.getItem('melo.drumPickerGroup') as DrumGroup) : 'kick';
  function drumPicker(kit: DrumKitOptions | undefined): HTMLElement {
    const shown = lanesNow().map((l) => l.id);
    const plain = (id: string) => t(`drumSound.${id}` as TextKey).replace(/\s*[(（][^)）]*[)）]\s*$/, '');
    const useLane = (laneId: string, variant: string) => {
      const lane = DRUM_LANES.find((l) => l.id === laneId)!;
      store.update(() => {
        const d = draft();
        if (!shown.includes(laneId)) d.drumLanes = [...shown, laneId];
        const i = variantIds(laneId).indexOf(variant);
        if (i >= 0) (d.soundParams ??= {})[`drum.${laneId}.sound`] = i;
      });
      drumLaneId = laneId;
      // The drum just added or changed is the one the next mouth beat goes to.
      beatTarget = laneId;
      localStorage.setItem('melo.beatTarget', laneId);
      renderToolbar();
      toast(t(shown.includes(laneId) ? 'drums.changedSound' : 'drums.addedRow', { drum: t(`drum.${laneId}` as TextKey) }));
      beatGrid.render();
      renderDrumMix();
      renderPalette();
      setTimeout(() => void engine.playNote(draft().presetId, lane.pitch, 0.25), 60);
    };
    const tabs = h(
      'div',
      { class: 'chips drum-picker__tabs', role: 'tablist' },
      DRUM_GROUPS.map((g) =>
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            class: `chip chip--small${g === pickerGroup ? ' is-active' : ''}`,
            'aria-selected': String(g === pickerGroup),
            onClick: () => {
              pickerGroup = g;
              localStorage.setItem('melo.drumPickerGroup', g);
              renderDrumMix();
            },
          },
          t(`drumGroup.${g}` as TextKey),
          DRUM_LANES.some((l) => l.group === g && shown.includes(l.id)) ? h('span', { class: 'drum-picker__dot', 'aria-hidden': 'true' }) : null,
        ),
      ),
    );
    // Lanes that are the same drum (kick / kick2, snare / snare2, crash / crash2, ride / ride2) share one card.
    const families = new Map<string, typeof DRUM_LANES>();
    for (const l of DRUM_LANES.filter((x) => x.group === pickerGroup)) {
      const f = l.id.replace(/2$/, '');
      families.set(f, [...(families.get(f) ?? []), l]);
    }
    const cards = [...families.values()].map((lanes) => {
      const inBeat = lanes.filter((l) => shown.includes(l.id));
      const target = lanes.find((l) => l.id === drumLaneId && shown.includes(l.id)) ?? inBeat[0];
      const current = target ? drumSetting(kit, draft().soundParams, target.id).variant : null;
      const variants = [...new Set(lanes.flatMap((l) => variantIds(l.id)))];
      const free = lanes.find((l) => !shown.includes(l.id));
      const chip = (id: string) =>
        h(
          'button',
          {
            type: 'button',
            class: `chip chip--small${id === current ? ' is-active' : ''}`,
            'aria-pressed': String(id === current),
            onClick: () => {
              const lane = target && variantIds(target.id).includes(id) ? target : (lanes.find((l) => !shown.includes(l.id) && variantIds(l.id).includes(id)) ?? lanes.find((l) => variantIds(l.id).includes(id))!);
              useLane(lane.id, id);
            },
          },
          plain(id),
        );
      const real = variants.filter((v) => v.startsWith('real'));
      const made = variants.filter((v) => !v.startsWith('real'));
      return h(
        'div',
        { class: `drum-picker__card${inBeat.length ? ' is-shown' : ''}` },
        h(
          'div',
          { class: 'drum-picker__card-head' },
          h('strong', {}, t(`drum.${lanes[0].id}` as TextKey)),
          inBeat.map((l) =>
            h(
              'button',
              { type: 'button', class: `drum-picker__tag${l.id === target?.id ? ' is-active' : ''}`, title: t('drums.pickRow'), onClick: () => ((drumLaneId = l.id), beatGrid.render(), renderDrumMix(), renderPalette()) },
              `${t(`drum.${l.id}` as TextKey)}: ${plain(drumSetting(kit, draft().soundParams, l.id).variant)}`,
            ),
          ),
          h('span', { class: 'library__spacer' }),
          free && inBeat.length
            ? h('button', { type: 'button', class: 'chip chip--small chip--tool', onClick: () => useLane(free.id, variantIds(free.id)[0]) }, `+ ${t('drums.another')}`)
            : null,
        ),
        real.length ? h('div', { class: 'drum-picker__line' }, h('span', { class: 'drum-picker__kind is-real' }, t('drums.recorded')), h('div', { class: 'chips' }, real.map(chip))) : null,
        made.length ? h('div', { class: 'drum-picker__line' }, h('span', { class: 'drum-picker__kind' }, t('drums.electronic')), h('div', { class: 'chips' }, made.map(chip))) : null,
      );
    });
    return h('div', { class: 'drum-picker' }, tabs, h('p', { class: 'hint' }, t('drums.pickerHint')), h('div', { class: 'drum-picker__cards' }, cards));
  }
  let pickerLayer: HTMLElement | null = null;
  /** Escape closes the floating "Add drum" list. */
  function pickerKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !pickerLayer) return;
    e.stopPropagation();
    pickerOpen = false;
    renderDrumMix();
  }

  function showPicker(content: HTMLElement | null) {
    if (!content) {
      pickerLayer?.remove();
      pickerLayer = null;
      document.removeEventListener('keydown', pickerKey, true);
      return;
    }
    document.addEventListener('keydown', pickerKey, true);
    const scroll = pickerLayer?.querySelector('.drum-picker')?.scrollTop ?? 0;
    pickerLayer?.remove();
    const close = () => {
      pickerOpen = false;
      renderDrumMix();
    };
    const box = h(
      'div',
      { class: 'drum-picker-pop', role: 'dialog', 'aria-label': t('drums.add') },
      h('div', { class: 'drum-picker-pop__head' }, h('strong', {}, t('drums.add')), IconButton({ icon: 'close', label: t('mic.close'), onClick: close })),
      content,
    );
    pickerLayer = h('div', { class: 'drum-picker-layer', onClick: (e: MouseEvent) => e.target === pickerLayer && close() }, box);
    document.body.append(pickerLayer);
    content.scrollTop = scroll;
  }

  /** The note editor in use: the beat grid for drum kits, the piano roll for everything else. */
  const editor = () => (drums() ? beatGrid : roll);

  const toolbarHost = h('div', { class: 'page__bar' });
  const statusHost = h('div', { class: 'studio__status' });
  const micNoticeHost = h('div', { class: 'studio__notice' });
  const soundHost = h('div', { class: 'stack' });
  const stylesHost = h('div', { class: 'chips' });
  let soundCategory: SoundCategory | 'all' = 'all';
  const paletteHost = h('div', { class: 'stack' });
  const hintHost = h('p', { class: 'hint' });

  // ---- humming ----
  async function toggleRecord() {
    if (rec.kind === 'recording') return finishRecording();
    if (rec.kind === 'detecting') return;
    engine.stop();
    const status = await micStatus();
    if (status !== 'ok') return showMicNotice(status);
    try {
      // Mouth drums for one drum over a beat that already has other drums: the app plays them along,
      // so the new hits land in time with them (echo cancellation keeps the speakers out of the recording).
      const lane = drums() ? DRUM_LANES.find((l) => l.id === beatTarget) : undefined;
      const along = lane ? draft().notes.filter((n) => n.pitch !== lane.pitch) : [];
      const r = await startRecording(store.ui.micId, { echoCancel: along.length > 0 });
      beatTake = { pitch: lane?.pitch };
      if (along.length) {
        await engine.listen({ notes: along, lengthBeats: draft().bars * 4 });
        beatTake.anchor = (engine.beatZeroAt - r.startedAt) / 1000;
      }
      rec = { kind: 'recording', rec: r, startedAt: performance.now() };
      renderToolbar();
      meterLoop();
    } catch (e) {
      console.warn('Microphone failed', e);
      const s = micErrorStatus(e);
      showMicNotice(s === 'ok' ? 'unsupported' : s);
    }
  }

  /** Stays visible until closed, because it explains what to do instead. */
  function showMicNotice(status: Exclude<MicStatus, 'ok'>) {
    micNoticeHost.replaceChildren(MicNotice(status, { onOpenFile: () => fileInput.click(), onClose: () => micNoticeHost.replaceChildren() }));
  }

  async function finishRecording() {
    if (rec.kind !== 'recording') return;
    const r = rec.rec;
    if (drums()) {
      engine.stop();
      return beatFrom(() => r.stop(), t('tune.recording'), beatTake);
    }
    await detectFrom(() => r.stop(), defaultDetectSettings('hum'), t('tune.recording'));
  }

  /** Mouth drums → a beat: kicks, snares and hi-hats on the grid (detection/beatbox.ts). */
  let beatSensitivity = 0.5;
  /** Which drum the mouth beat is for: 'auto' = find kick / snare / hi-hat, else a lane id (every hit goes there). */
  let beatTarget = localStorage.getItem('melo.beatTarget') ?? 'auto';
  /** The take being recorded: forced drum, and where beat 0 is in the recording when the beat played along. */
  let beatTake: BeatTake = {};
  async function beatFrom(getAudio: () => Promise<AudioBuffer>, name: string, take: BeatTake = { pitch: DRUM_LANES.find((l) => l.id === beatTarget)?.pitch }) {
    engine.stop();
    rec = { kind: 'detecting', pct: 0 };
    renderToolbar();
    try {
      const audio = await getAudio();
      lastAudio = { audio, name };
      const { detectBeats, mixDown } = await import('../../detection/beatbox');
      const anchored = take.anchor !== undefined;
      const result = detectBeats(mixDown(audio), audio.sampleRate, {
        sensitivity: beatSensitivity,
        kind: take.pitch,
        ...(anchored ? { anchor: take.anchor, tempo: store.project.tempo, loopSteps: draft().bars * 16 } : {}),
      });
      if (!result.hits.length) toast(t('beat.none'), 'error');
      else {
        commit(() => {
          const d = draft();
          const made = result.hits.map((hit) => ({ id: uid('n'), pitch: hit.pitch, start: hit.step / 4, duration: 0.25, velocity: hit.velocity }));
          // One drum: only that drum's row is replaced, the other drums stay.
          d.notes = take.pitch !== undefined ? [...d.notes.filter((n) => n.pitch !== take.pitch), ...made] : made;
          if (!anchored) d.bars = Math.min(MAX_BARS, Math.max(take.pitch !== undefined ? d.bars : 1, result.bars));
          const lane = DRUM_LANES.find((l) => l.pitch === take.pitch);
          if (lane && d.drumLanes && !d.drumLanes.includes(lane.id)) d.drumLanes = [...d.drumLanes, lane.id];
        });
        beatGrid.render();
        toast(t('beat.found', { n: result.hits.length }));
      }
      showBeatNotice(result.hits, anchored ? store.project.tempo : result.tempo, audio, take);
    } catch (e) {
      console.error(e);
      toast(t('toast.detectFailed'), 'error');
    } finally {
      rec = { kind: 'idle' };
      renderToolbar();
      renderCursor();
    }
  }

  /** What was found, the speed it was made at, and "fewer / more hits" to try again. */
  function showBeatNotice(hits: { pitch: number }[], tempo: number, audio: AudioBuffer, take: BeatTake) {
    const count = (...p: number[]) => hits.filter((x) => p.includes(x.pitch)).length;
    const song = store.project.tempo;
    const again = (d: number) => {
      beatSensitivity = Math.min(0.95, Math.max(0.05, beatSensitivity + d));
      void beatFrom(async () => audio, lastAudio?.name ?? '', take);
    };
    const lane = DRUM_LANES.find((l) => l.pitch === take.pitch);
    micNoticeHost.replaceChildren(
      h(
        'div',
        { class: 'notice' },
        h('span', { class: 'notice__icon', html: iconSvg('drums') }),
        h(
          'div',
          { class: 'notice__text' },
          h('strong', {}, lane ? t('beat.summaryOne', { n: hits.length, drum: t(`drum.${lane.id}` as TextKey) }) : t('beat.summary', { kick: count(36), snare: count(38), hat: count(42, 46) })),
          h('p', {}, Math.abs(tempo - song) > 3 ? t('beat.speedDiff', { mine: tempo, song }) : t('beat.speedSame')),
          h(
            'div',
            { class: 'button-row' },
            Math.abs(tempo - song) > 3
              ? Button({ label: t('beat.useSpeed', { n: tempo }), variant: 'primary', onClick: () => (store.update((p) => (p.tempo = tempo)), showBeatNotice(hits, tempo, audio, take)) })
              : null,
            Button({ label: t('beat.fewer'), variant: 'subtle', onClick: () => again(0.15) }),
            Button({ label: t('beat.more'), variant: 'subtle', onClick: () => again(-0.15) }),
            Button({ label: t('mic.close'), variant: 'subtle', onClick: () => micNoticeHost.replaceChildren() }),
          ),
        ),
      ),
    );
  }

  /** A saved recording (e.g. a voice memo) can be used instead of the live microphone. */
  const fileInput = h('input', { type: 'file', accept: 'audio/*', hidden: true });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || rec.kind !== 'idle') return;
    // Ask what is in the file: one voice and a full song need different note finders.
    const choose = (mode: DetectMode) => {
      micNoticeHost.replaceChildren();
      void detectFrom(
        async () => {
          const ctx = new AudioContext();
          try {
            return await ctx.decodeAudioData(await file.arrayBuffer());
          } finally {
            void ctx.close();
          }
        },
        defaultDetectSettings(mode),
        file.name,
      );
    };
    micNoticeHost.replaceChildren(
      h(
        'div',
        { class: 'notice' },
        h('span', { class: 'notice__icon', html: iconSvg('note') }),
        h(
          'div',
          { class: 'notice__text' },
          h('strong', {}, t('detect.ask', { name: file.name })),
          h('p', {}, t('detect.askHint')),
          h(
            'div',
            { class: 'button-row' },
            Button({ label: t('detect.hum'), icon: 'mic', onClick: () => choose('hum') }),
            Button({ label: t('detect.songMelody'), icon: 'lead', onClick: () => choose('songMelody') }),
            Button({ label: t('detect.song'), icon: 'layers', onClick: () => choose('song') }),
            Button({
              label: t('beat.fromFile'),
              icon: 'drums',
              onClick: () => {
                micNoticeHost.replaceChildren();
                if (!drums()) setMode('drums');
                void beatFrom(async () => {
                  const ctx = new AudioContext();
                  try {
                    return await ctx.decodeAudioData(await file.arrayBuffer());
                  } finally {
                    void ctx.close();
                  }
                }, file.name);
              },
            }),
            Button({ label: t('mic.close'), variant: 'subtle', onClick: () => micNoticeHost.replaceChildren() }),
          ),
        ),
      ),
    );
  });

  /** The last file or recording, kept so the note finder can be tuned and run again. */
  let lastAudio: { audio: AudioBuffer; name: string } | null = null;

  async function detectFrom(getAudio: () => Promise<AudioBuffer>, settings: DetectSettings, name: string) {
    const mode = settings.mode;
    engine.stop();
    rec = { kind: 'detecting', pct: 0 };
    renderToolbar();
    try {
      const audio = await getAudio();
      lastAudio = { audio, name };
      // Loaded on demand: the note-finding code is large.
      const { detectNotes } = await import('../../detection/basicPitch');
      if (mode !== 'hum' && audio.duration - settings.fromSeconds > MAX_SONG_SECONDS) toast(t('detect.tooLong', { s: MAX_SONG_SECONDS }));
      const result = await detectNotes(
        audio,
        store.project.tempo,
        (pct) => {
          rec = { kind: 'detecting', pct };
          renderStatus();
        },
        settings,
      );
      showTuner(result.notes.length, audio.duration, settings, result.tempo);
      if (!result.notes.length) toast(t('toast.noNotesFound'), 'error');
      else {
        fitIntoRange(result.notes);
        commit(() => {
          draft().notes = result.notes;
          draft().bars = Math.max(result.bars, 1);
        });
        cursor = notesEnd();
        editor().scrollToNotes();
        toast(t('toast.notesFound', { n: result.notes.length }));
        // The hum itself becomes a sound too ("My voice"), only from the start of a recording.
        if (result.raw && mode === 'hum' && settings.fromSeconds === 0) {
          const { makeVoiceSound } = await import('../../audio/voice');
          makeVoiceSound(audio, result.raw)
            .then((ok) => {
              if (!ok) return;
              engine.resetPreview();
              setTimeout(() => toast(t('toast.voiceReady')), 2500);
            })
            .catch((e) => console.warn('Could not make "My voice"', e));
        }
      }
    } catch (e) {
      console.error(e);
      toast(t('toast.detectFailed'), 'error');
    } finally {
      rec = { kind: 'idle' };
      renderToolbar();
      renderCursor();
    }
  }

  function showTuner(found: number, seconds: number, settings: DetectSettings, mine?: number) {
    if (!lastAudio) return;
    const { audio } = lastAudio;
    const song = store.project.tempo;
    micNoticeHost.replaceChildren(
      DetectTuner({
        name: lastAudio.name,
        found,
        seconds,
        settings,
        speed: mine && Math.abs(mine - song) > 3 ? { mine, song, onUse: () => (store.update((p) => (p.tempo = mine)), showTuner(found, seconds, settings, mine)) } : undefined,
        onFind: (next) => void detectFrom(async () => audio, next, lastAudio?.name ?? ''),
        onClose: () => micNoticeHost.replaceChildren(),
      }),
    );
  }

  /**
   * Moves the notes by whole octaves so as many as possible are visible on the grid,
   * then folds any note still outside it by octaves (a song can be wider than the grid).
   */
  function fitIntoRange(notes: Note[]) {
    const inRange = (p: number) => p >= rollLow && p <= rollHigh;
    let best = 0;
    let bestCount = -1;
    for (const shift of [0, 12, -12, 24, -24, 36, -36]) {
      const count = notes.filter((n) => inRange(n.pitch + shift)).length;
      if (count > bestCount) [best, bestCount] = [shift, count];
    }
    for (const n of notes) {
      let p = n.pitch + best;
      while (p < rollLow) p += 12;
      while (p > rollHigh) p -= 12;
      n.pitch = p;
    }
  }

  function meterLoop() {
    if (rec.kind !== 'recording') return;
    const secs = (performance.now() - rec.startedAt) / 1000;
    if (secs >= MAX_RECORD_SECONDS) {
      void finishRecording();
      return;
    }
    renderStatus(rec.rec.level(), Math.floor(secs));
    requestAnimationFrame(meterLoop);
  }

  // ---- editing ----
  function shiftPitch(dir: -1 | 1) {
    const step = presets.pitchStep * dir;
    const notes = draft().notes;
    if (!notes.length) return;
    const lo = Math.min(...notes.map((n) => n.pitch));
    const hi = Math.max(...notes.map((n) => n.pitch));
    if (lo + step < rollLow || hi + step > rollHigh) return;
    commit(() => notes.forEach((n) => (n.pitch += step)));
    void engine.playNote(draft().presetId, (dir > 0 ? hi : lo) + step, 0.5);
  }

  function setBars(bars: number) {
    const b = Math.max(1, Math.min(MAX_BARS, bars));
    cursor = Math.min(cursor, b * BEATS_PER_BAR);
    if (loopRange && loopRange.end > b * BEATS_PER_BAR) {
      loopRange = null;
      if (listenSource === 'marked') listenSource = 'whole';
    }
    commit(() => {
      const d = draft();
      d.bars = b;
      const limit = b * BEATS_PER_BAR;
      d.notes = d.notes.filter((n) => n.start < limit);
      d.notes.forEach((n) => (n.duration = Math.min(n.duration, limit - n.start)));
    });
  }

  /** Which drum the mouth beat is for: Auto (kick / snare / hi-hat found by sound) or one drum row. */
  function beatTargetSelect(disabled: boolean): HTMLElement {
    const lanes = lanesNow();
    if (beatTarget !== 'auto' && !lanes.some((l) => l.id === beatTarget)) beatTarget = 'auto';
    const sel = h(
      'select',
      { 'aria-label': t('beat.target'), title: t('beat.targetHint'), disabled },
      h('option', { value: 'auto', selected: beatTarget === 'auto' }, t('beat.targetAuto')),
      lanes.map((l) => h('option', { value: l.id, selected: beatTarget === l.id }, t(`drum.${l.id}` as TextKey))),
    ) as HTMLSelectElement;
    sel.addEventListener('change', () => {
      beatTarget = sel.value;
      localStorage.setItem('melo.beatTarget', beatTarget);
    });
    return h('label', { class: 'tb-bars tb-target' }, h('span', {}, t('beat.target')), sel);
  }

  /** A number box for the clip length, so long clips (16, 20... bars) need no clicking. */
  function barsInput(bars: number): HTMLElement {
    const input = h('input', { type: 'number', min: '1', max: String(MAX_BARS), step: '1', value: String(bars), 'aria-label': t('studio.barsLabel') }) as HTMLInputElement;
    const apply = () => {
      const n = Math.round(Number(input.value));
      if (!Number.isFinite(n) || n === draft().bars) return void (input.value = String(draft().bars));
      setBars(n);
    };
    input.addEventListener('change', apply);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
    });
    return h('label', { class: 'tb-bars', title: t('studio.barsLabel') }, input, h('span', {}, t('studio.barsLabel')));
  }

  function clearNotes() {
    cursor = 0;
    commit(() => (draft().notes = []));
  }

  /** Last melody sound and last drum kit, for the Melody / Drums switch. */
  const lastSound = (kind: 'melody' | 'drums') => {
    const id = localStorage.getItem(`melo.last.${kind}`);
    const ok = id && listSounds().some((x) => x.id === id && (x.category === 'drums') === (kind === 'drums'));
    return ok ? id! : kind === 'drums' ? 'drumsClassic' : 'piano';
  };

  function pickSound(soundId: string) {
    const sound = getSound(soundId);
    // Melody notes and drum hits do not mix: keep the current work as a clip and start fresh.
    const switching = drums() !== (sound.category === 'drums');
    if (switching && draft().notes.length) {
      if (save(false, true)) toast(t('toast.keptAsClip'));
      newDraft();
    }
    store.update(() => {
      if (draft().presetId !== sound.id) {
        // Styles belong to one sound; per-drum settings carry over to another kit.
        const keepDrums = sound.category === 'drums' && drums() ? Object.entries(draft().soundParams ?? {}).filter(([k]) => k.startsWith('drum.')) : [];
        delete draft().soundParams;
        if (keepDrums.length) draft().soundParams = Object.fromEntries(keepDrums);
        delete draft().effects.palette; // a new sound starts with every palette dot in the middle
      }
      draft().presetId = sound.id;
    });
    localStorage.setItem(`melo.last.${sound.category === 'drums' ? 'drums' : 'melody'}`, sound.id);
  }

  /** Melody / Drums switch: goes back to the last sound of that kind. */
  function setMode(kind: 'melody' | 'drums') {
    if ((kind === 'drums') !== drums()) pickSound(lastSound(kind));
  }

  // ---- clips ----
  /** Saves the notes as a clip (or updates the clip being edited). Returns it. */
  function save(asNew: boolean, quiet = false): Pattern | null {
    const d = draft();
    if (!d.notes.length) {
      toast(t('toast.noNotes'), 'error');
      return null;
    }
    const sourceId = store.project.draftSourceId;
    const existing = !asNew && sourceId ? store.project.patterns.find((p) => p.id === sourceId) : undefined;
    let result: Pattern | null = existing ?? null;
    store.update((p) => {
      const copy = structuredClone(d);
      if (existing) {
        Object.assign(existing, { notes: copy.notes, bars: copy.bars, presetId: copy.presetId, soundParams: copy.soundParams, effects: copy.effects, plugins: copy.plugins, drumLanes: copy.drumLanes, swing: copy.swing, drumFx: copy.drumFx });
        // Clips share these notes, so their length follows the clip.
        p.clips.filter((c) => c.patternId === existing.id).forEach((c) => (c.length = copy.bars));
      } else {
        const name = `${drums() ? t('studio.beat') : t('studio.melody')} ${p.patterns.length + 1}`;
        const pattern: Pattern = { ...copy, id: newPattern().id, name };
        p.patterns.push(pattern);
        p.draftSourceId = pattern.id;
        result = pattern;
      }
    });
    if (!quiet) toast(existing ? t('toast.clipUpdated') : t('toast.clipSaved'));
    return result;
  }

  /** Saves the clip and puts it at the end of the matching row in the song, in one step. */
  function addToSong() {
    const pattern = save(false, true);
    if (!pattern) return;
    const p = store.project;
    const category = getSound(pattern.presetId).category;
    const wantKind = category === 'drums' ? 'drums' : category === 'bass' ? 'bass' : category === 'fx' ? 'row4' : 'melody';
    let index = p.tracks.findIndex((tr) => tr.kind === wantKind);
    if (index < 0 && (wantKind === 'drums' || wantKind === 'row4')) {
      // No drum / effects row yet: add one if there is room, else use the last row.
      if (p.tracks.length < MAX_ROWS) store.update((proj) => proj.tracks.push(newTrack(wantKind, wantKind === 'row4' ? t('arrange.fxRow') : '')));
      index = store.project.tracks.length - 1;
    }
    index = Math.max(0, index);
    const track = p.tracks[index];
    if (!track) return;
    const start = Math.max(0, ...p.clips.filter((c) => c.trackId === track.id).map((c) => c.start + c.length));
    const clip: Clip = { id: uid('c'), trackId: track.id, patternId: pattern.id, start, length: pattern.bars, transpose: 0, slide: { mode: 'off', length: 0.3 } };
    store.update((proj) => placeWithStudioEffects(proj, clip, pattern));
    toast(t('toast.addedToSong', { row: trackName(track, index), bar: start + 1 }));
  }

  function newDraft() {
    undoStack.length = 0;
    cursor = 0;
    store.update((p) => {
      const keep = p.draft;
      p.draft = { ...newPattern(), presetId: keep.presetId, soundParams: keep.soundParams && { ...keep.soundParams }, effects: { ...keep.effects }, plugins: structuredClone(keep.plugins ?? []) };
      p.draftSourceId = null;
    });
    lastSnap = snap();
  }

  // ---- rendering ----
  function renderToolbar() {
    const tool = store.ui.tool;
    const d = draft();
    const editing = store.project.draftSourceId ? store.project.patterns.find((p) => p.id === store.project.draftSourceId) : undefined;
    const busy = rec.kind !== 'idle';
    const groups: ToolbarGroupDef[] = [
      {
        id: 'mode',
        bare: true,
        items: [
          { id: 'modeMelody', icon: 'piano', label: t('studio.modeMelody'), showLabel: true, active: !drums(), disabled: busy, onClick: () => setMode('melody') },
          { id: 'modeDrums', icon: 'drums', label: t('studio.modeDrums'), showLabel: true, active: drums(), disabled: busy, onClick: () => setMode('drums') },
        ],
      },
      {
        id: 'record',
        bare: true,
        items: [
          {
            id: 'record',
            icon: rec.kind === 'recording' ? 'stop' : 'mic',
            label: rec.kind === 'recording' ? t('studio.stopRecording') : drums() ? t('studio.recordBeat') : t('studio.record'),
            primary: true,
            tone: 'record',
            disabled: rec.kind === 'detecting',
            // In Melody, humming becomes notes; in Drums, mouth drums ("b", "k", "ts") become a beat.
            onClick: () => void toggleRecord(),
          },
        ],
        content: drums() ? [beatTargetSelect(busy)] : [],
      },
      {
        id: 'edit',
        items: [
          { id: 'write', icon: 'keys', label: t('studio.write'), active: store.ui.writeKeys, onClick: () => store.setUi({ writeKeys: !store.ui.writeKeys }) },
          { id: 'draw', icon: 'pencil', label: t('studio.draw'), active: tool === 'draw', onClick: () => store.setUi({ tool: 'draw' }) },
          { id: 'erase', icon: 'eraser', label: t('studio.erase'), active: tool === 'erase', onClick: () => store.setUi({ tool: 'erase' }) },
          { id: 'undo', icon: 'undo', label: t('studio.undo'), onClick: undo, disabled: !undoStack.length },
        ],
      },
      PitchGroup(shiftPitch, busy || !d.notes.length),
      {
        id: 'length',
        low: true,
        items: [
          { id: 'shorter', icon: 'minus', label: t('studio.shorter'), onClick: () => setBars(d.bars - 1), disabled: d.bars <= 1 },
          { id: 'longer', icon: 'plus', label: t('studio.longer'), onClick: () => setBars(d.bars + 1), disabled: d.bars >= MAX_BARS },
          { id: 'clear', icon: 'trash', label: t('studio.clear'), onClick: clearNotes, disabled: !d.notes.length },
        ],
        content: [barsInput(d.bars)],
      },
      {
        id: 'more',
        low: true,
        items: [
          { id: 'new', icon: 'sparkle', label: t('studio.newDraft'), onClick: newDraft },
          { id: 'openRecording', icon: 'upload', label: t('studio.openRecording'), onClick: () => fileInput.click(), disabled: busy },
          { id: 'save', icon: 'save', label: editing ? t('studio.update') : t('studio.save'), onClick: () => save(false), disabled: busy },
          ...(editing ? [{ id: 'saveNew', icon: 'copy', label: t('studio.saveNew'), onClick: () => save(true) }] : []),
        ],
      },
      {
        id: 'song',
        end: true,
        items: [{ id: 'addToSong', icon: 'layers', label: t('studio.addToSong'), showLabel: true, tone: 'accent', onClick: addToSong, disabled: busy || !d.notes.length }],
      },
    ];
    // Drums: no higher/lower, and the beat grid needs no draw/erase tools. Record stays (it switches to melody).
    const hiddenForDrums = new Set(['pitch', 'draw', 'erase', 'openRecording']);
    const shown = drums()
      ? groups.filter((g) => !hiddenForDrums.has(g.id)).map((g) => ({ ...g, items: (g.items ?? []).filter((i) => !hiddenForDrums.has(i.id)) }))
      : groups;
    toolbarHost.replaceChildren(Toolbar(shown));
    renderStatus();
  }

  function renderStatus(level = 0, seconds = 0) {
    const editing = store.project.draftSourceId ? store.project.patterns.find((p) => p.id === store.project.draftSourceId) : undefined;
    if (rec.kind === 'recording') {
      statusHost.replaceChildren(
        h('span', { class: 'rec-dot' }),
        h('span', { class: 'status__text' }, t('studio.recording', { seconds })),
        h('span', { class: 'meter' }, h('span', { class: 'meter__fill', style: { width: `${Math.round(level * 100)}%` } })),
      );
    } else if (rec.kind === 'detecting') {
      statusHost.replaceChildren(h('span', { class: 'status__text' }, t('studio.detecting', { pct: Math.round(rec.pct * 100) })));
    } else if (editing) {
      statusHost.replaceChildren(h('span', { class: 'status__text status__text--muted' }, t('studio.editing', { name: editing.name })));
    } else statusHost.replaceChildren();
    statusHost.hidden = !statusHost.childNodes.length;
  }

  function renderHint() {
    if (drums()) {
      hintHost.textContent = draft().notes.length ? t('studio.beatKeysHint') : `${t('studio.beatEmpty')} ${t('studio.beatKeysHint')}`;
      return;
    }
    if (getSound(draft().presetId).category === 'fx') {
      hintHost.textContent = t('studio.fxHint');
      return;
    }
    const keys = t('studio.keysHint', { note: `C${Math.floor(baseNote / 12) - 1}` });
    hintHost.textContent = draft().notes.length ? keys : `${t('studio.empty')} ${keys}`;
  }

  /** Ready-made beats: fill the grid (a fill only changes the last bar). */
  function applyBeat(id: string) {
    const beat = BEATS.find((b) => b.id === id);
    if (!beat) return;
    commit(() => {
      const d = draft();
      const firstBar = beat.lastBar ? d.bars - 1 : 0;
      d.notes = d.notes.filter((n) => n.start < firstBar * BEATS_PER_BAR);
      for (let bar = firstBar; bar < d.bars; bar++) d.notes.push(...beatNotes(beat, bar));
    });
    if (!engine.isPlaying) void engine.play('pattern');
  }

  /** Two small lists: the lowest and the highest key shown on the piano. */
  function rangePicker(): HTMLElement {
    const select = (label: string, choices: number[], value: number, onPick: (v: number) => void) => {
      const sel = h('select', { class: 'zoom__select', 'aria-label': label, title: label }, choices.map((m) => h('option', { value: String(m), selected: m === value }, noteName(m)))) as HTMLSelectElement;
      sel.addEventListener('change', () => onPick(Number(sel.value)));
      return sel;
    };
    return h(
      'div',
      { class: 'zoom__group' },
      h('span', { class: 'zoom__axis', 'aria-hidden': 'true' }, '🎹'),
      select(t('studio.lowestKey'), LOW_CHOICES, rollLow, (v) => setRange(v, rollHigh)),
      h('span', { class: 'zoom__axis' }, '–'),
      select(t('studio.highestKey'), HIGH_CHOICES, rollHigh, (v) => setRange(rollLow, v)),
    );
  }

  /** The note panel: piano roll for melodies, beat grid (+ ready-made beats) for drums. */
  let editorMode: 'melody' | 'drums' | null = null;
  function renderEditorPanel(force = false) {
    const mode = drums() ? 'drums' : 'melody';
    if (mode === editorMode && !force) return;
    editorMode = mode;
    const children: HTMLElement[] = [hintHost];
    if (mode === 'drums') {
      children.push(
        h(
          'div',
          { class: 'beat-tools' },
          h('span', { class: 'sound__label' }, t('studio.readyBeats')),
          h(
            'div',
            { class: 'chips' },
            BEATS.map((b) => h('button', { type: 'button', class: 'chip', onClick: () => applyBeat(b.id) }, t(`beat.${b.id}` as TextKey))),
          ),
        ),
      );
    }
    children.push(editor().el);
    if (mode === 'drums') {
      renderDrumMix();
      children.push(drumMixHost);
    }
    if (mode === 'melody') {
      children.push(heightGrip());
      requestAnimationFrame(() => rollHeight && setRollHeight(rollHeight));
    }
    const zoomGroup = (axis: string, minus: IconButtonDef, plus: IconButtonDef) =>
      h('div', { class: 'zoom__group' }, h('span', { class: 'zoom__axis', 'aria-hidden': 'true' }, axis), IconButton(minus), IconButton(plus));
    const zoomBar = h(
      'div',
      { class: 'zoom', dir: 'ltr' },
      zoomGroup(
        '↔',
        { icon: 'minus', label: t('studio.zoomOut'), disabled: zoom.x === 0, onClick: () => setZoom({ ...zoom, x: zoom.x - 1 }) },
        { icon: 'plus', label: t('studio.zoomIn'), disabled: zoom.x === ZOOM_X.length - 1, onClick: () => setZoom({ ...zoom, x: zoom.x + 1 }) },
      ),
      mode === 'melody'
        ? zoomGroup(
            '↕',
            { icon: 'minus', label: t('studio.zoomShorter'), disabled: zoom.y === 0, onClick: () => setZoom({ ...zoom, y: zoom.y - 1 }) },
            { icon: 'plus', label: t('studio.zoomTaller'), disabled: zoom.y === ZOOM_Y.length - 1, onClick: () => setZoom({ ...zoom, y: zoom.y + 1 }) },
          )
        : null,
      mode === 'melody' ? rangePicker() : null,
      mode === 'melody' ? IconButton({ icon: 'piano', label: t('studio.fitKeys'), onClick: fitAllKeys }) : null,
    );
    editorHost.replaceChildren(Panel(mode === 'drums' ? t('studio.beat') : t('studio.melody'), children, { class: 'panel--melody', actions: [zoomBar] }));
    editor().render();
    requestAnimationFrame(() => editor().scrollToNotes());
  }

  function renderSound() {
    const d = draft();
    // One system: the Melody / Drums switch decides what is listed. Melody = every instrument (bass and
    // background sounds too), Drums = only drum kits, with no category chips.
    const inDrums = drums();
    const all = listSounds().filter((x) => (x.category === 'drums') === inDrums);
    const used = inDrums ? [] : SOUND_CATEGORIES.filter((c) => all.some((x) => x.category === c));
    if (soundCategory !== 'all' && !used.includes(soundCategory)) soundCategory = 'all';
    const chip = (label: string, active: boolean, onClick: () => void) =>
      h('button', { type: 'button', class: `chip${active ? ' is-active' : ''}`, 'aria-pressed': String(active), onClick }, label);

    const categories = h(
      'div',
      { class: 'chips', role: 'group', 'aria-label': t('studio.soundKinds'), hidden: inDrums },
      (['all', ...used] as const).map((c) =>
        chip(categoryName(c), soundCategory === c, () => {
          soundCategory = c;
          renderSound();
        }),
      ),
    );
    const grid = h(
      'div',
      { class: 'preset-grid' },
      all
        .filter((x) => soundCategory === 'all' || x.category === soundCategory)
        .map((sound) =>
          PresetCard({
            name: soundName(sound),
            icon: sound.icon,
            selected: sound.id === d.presetId,
            onSelect: () => pickSound(sound.id),
            onPreview: () => void engine.previewPreset(sound.id),
          }),
        ),
    );

    const sound = getSound(d.presetId);
    const adv = AdvancedPanel(
      [
        {
          plugin: { id: `sound:${sound.id}`, name: 'sound', techName: 'Envelope · Filter', params: soundParamsFor(sound) },
          get: (id) => soundParamValue(sound, draft().soundParams, id),
          set: (id, v) => {
            (draft().soundParams ??= {})[id] = v;
            renderStyles();
            store.update(() => undefined, 'sound');
          },
        },
      ],
      () => {
        delete draft().soundParams;
        renderStyles();
        store.update(() => undefined, 'sound');
      },
    );
    const more = h(
      'button',
      { type: 'button', class: 'link-btn', onClick: () => store.setUi({ tab: 'settings' }) },
      h('span', { html: iconSvg('package') }),
      t('studio.moreSounds'),
    );
    renderStyles();
    soundHost.replaceChildren(
      categories,
      grid,
      h('p', { class: 'sound__label' }, t('studio.styles', { sound: soundName(sound) })),
      stylesHost,
      adv.el,
      h('div', { class: 'sound__foot' }, more),
    );
  }

  /** The ready-made styles of the chosen sound (Soft, Bright, Short...). */
  function renderStyles() {
    const d = draft();
    stylesHost.replaceChildren(
      ...presetsFor(d.presetId).map((preset) => {
        const active = isPresetActive(preset, d.soundParams);
        return h(
          'button',
          {
            type: 'button',
            class: `chip${active ? ' is-active' : ''}`,
            'aria-pressed': String(active),
            onClick: () => {
              store.update(() => {
                if (Object.keys(preset.params).length) draft().soundParams = { ...preset.params };
                else delete draft().soundParams;
              });
              void engine.previewPreset(d.presetId);
            },
          },
          soundPresetName(preset),
        );
      }),
    );
  }

  // ---- listening in a loop: the Studio sound on a chosen part or a test phrase ----
  const listenSources = () => (drums() ? DRUM_SOURCES : MELODY_SOURCES);

  /** The notes to loop for the chosen source, or null when there is nothing to play. */
  function audition(): Audition | null {
    const d = draft();
    if (!listenSources().includes(listenSource)) listenSource = 'whole';
    switch (listenSource) {
      case 'whole':
        return d.notes.length ? { notes: d.notes, lengthBeats: totalBeats() } : null;
      case 'marked': {
        if (!loopRange) return null;
        const { start, end } = loopRange;
        const notes = d.notes
          .filter((n) => n.start < end && n.start + n.duration > start)
          .map((n) => {
            const from = Math.max(n.start, start);
            return { pitch: n.pitch, velocity: n.velocity, start: from - start, duration: Math.min(n.start + n.duration, end) - from };
          });
        return { notes, lengthBeats: end - start }; // an empty part plays silence, which is still a loop
      }
      case 'hit': {
        // The picked drum (or the kick) on every beat, to hear its sound change while shaping it
        const lane = DRUM_LANES.find((l) => l.id === drumLaneId) ?? DRUM_LANES.find((l) => l.id === 'kick')!;
        return { notes: [0, 1, 2, 3].map((b) => ({ pitch: lane.pitch, start: b, duration: 0.25, velocity: 0.9 })), lengthBeats: BEATS_PER_BAR };
      }
      case 'oneNote': {
        // One of the clip's own notes (the one used most), repeated, else a plain middle note
        const count = new Map<number, number>();
        for (const n of d.notes) count.set(n.pitch, (count.get(n.pitch) ?? 0) + 1);
        const own = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        const root = own ?? (getSound(d.presetId).category === 'bass' ? 36 : 60);
        return { notes: [{ pitch: root, start: 0, duration: 1.5, velocity: 0.8 }, { pitch: root, start: 2, duration: 1.5, velocity: 0.8 }], lengthBeats: BEATS_PER_BAR };
      }
      case 'beat': {
        const rock = BEATS.find((b) => b.id === 'rock') ?? BEATS[0];
        return { notes: beatNotes(rock, 0), lengthBeats: BEATS_PER_BAR };
      }
      default: {
        // Bass sounds play the phrase lower, where a bass lives.
        const root = getSound(d.presetId).category === 'bass' ? 36 : 60;
        return { notes: phrase(root, PHRASES[listenSource]), lengthBeats: BEATS_PER_BAR };
      }
    }
  }

  /** Where the looped notes sit on the grid (for the playhead); null for a test phrase. */
  function listenOffset(): number | null {
    if (listenSource === 'whole') return 0;
    if (listenSource === 'marked') return loopRange?.start ?? 0;
    return null;
  }

  function startListening() {
    const a = audition();
    if (!a) {
      if (listenSource === 'marked') toast(t('listen.markedEmpty'));
      else toast(t('toast.noNotes'), 'error');
      return;
    }
    void engine.listen(a);
  }

  /** While listening, changes (notes, marked part, chosen source) are heard at once. */
  function relisten() {
    if (!engine.isListening) return;
    const a = audition();
    if (a) void engine.listen(a);
    else engine.pause();
  }

  /** The Listen / Repeat buttons live in their own host so starting a loop does not redraw the sliders. */
  const listenBtnHost = h('span', { class: 'listen__btns' });
  function renderListenButton() {
    const listening = engine.isListening;
    const repeating = listening && (listenSource === 'oneNote' || listenSource === 'hit');
    const small = (label: string, icon: string, active: boolean, onClick: () => void, title?: string) =>
      h('button', { type: 'button', class: `chip chip--small chip--tool${active ? ' is-active' : ''}`, 'aria-pressed': String(active), title: title ?? label, onClick }, h('span', { class: 'chip__icon', html: iconSvg(icon as never) }), label);
    listenBtnHost.replaceChildren(
      small(listening && !repeating ? t('palette.stopLoop') : t('palette.loop'), listening && !repeating ? 'pause' : 'loop', listening && !repeating, () => {
        if (engine.isListening && !repeating) return engine.pause();
        if (listenSource === 'oneNote' || listenSource === 'hit') listenSource = 'whole';
        renderPalette();
        startListening();
      }),
      small(repeating ? t('audition.stop') : drums() ? t('audition.hit') : t('audition.note'), repeating ? 'pause' : 'play', repeating, () => {
        if (repeating) return engine.pause();
        listenSource = drums() ? 'hit' : 'oneNote';
        renderPalette();
        startListening();
      }, t('audition.hint')),
    );
  }

  /** One compact panel: what to listen to, the three palette pads and the effects, all saved with the clip. */
  function renderPalette() {
    const d = draft();
    d.plugins ??= [];
    const chip = (src: ListenSource) => {
      const active = listenSource === src;
      return h(
        'button',
        {
          type: 'button',
          class: `chip chip--small${active ? ' is-active' : ''}`,
          'aria-pressed': String(active),
          title: src === 'marked' && !loopRange ? t('listen.markedEmpty') : undefined,
          onClick: () => {
            listenSource = src;
            renderPalette();
            if (src === 'marked' && !loopRange) toast(t('listen.markedEmpty'));
            relisten();
          },
        },
        t(`listen.${src}` as TextKey),
      );
    };
    // Drums: "how it sounds" shapes only the drum row that is picked, never the whole beat; the first row is picked by default.
    if (drums() && !DRUM_LANES.some((l) => l.id === drumLaneId)) {
      drumLaneId = lanesNow().find((l) => l.id === 'kick')?.id ?? lanesNow()[0]?.id ?? 'kick';
      beatGrid.render();
      renderDrumMix();
    }
    renderListenButton();
    const drumLane = drums() ? DRUM_LANES.find((l) => l.id === drumLaneId) : undefined;
    const laneFx = drumLane ? ((d.drumFx ??= {})[drumLane.id] ??= neutralDrumEffects()) : null;
    paletteHost.replaceChildren(
      SoundShaper({
        effects: laneFx ?? d.effects,
        plugins: laneFx ? undefined : d.plugins,
        drums: !!laneFx,
        shapeMore: drumLane ? drumLength(drumLane.id) : undefined,
        lead: drumLane ? drumColumns(drumLane.id) : undefined,
        synth: laneFx ? undefined : synthSection(),
        onChange: (structural) => store.update(() => undefined, structural ? 'project' : 'sound'),
        top: [
          drumLane ? h('span', { class: 'shaper__target' }, t('drums.shaping', { drum: t(`drum.${drumLane.id}` as TextKey) })) : null,
          h('span', { class: 'sound__label' }, t('listen.title')),
          h('div', { class: 'chips', role: 'group', 'aria-label': t('listen.title') }, listenSources().filter((s) => s !== 'oneNote' && s !== 'hit').map(chip)),
        ],
        buttons: [listenBtnHost],
        hint: t('effects.hint', { add: t('plugins.add') }),
      }),
    );
  }

  /** The sound's "Synth" settings (unison, octave layer, glide, filter sweep) as upright columns. */
  function synthSection() {
    const sound = getSound(draft().presetId);
    const avail = synthParamsFor(sound);
    const pick = (...ids: string[]) => ids.map((id) => avail.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p);
    return {
      cols: [
        { key: 'deep', params: pick('shift') },
        { key: 'width', params: pick('unison', 'unisonDetune', 'spread') },
        { key: 'layers', params: pick('octave', 'layerMix') },
        { key: 'filter', params: pick('filterEnv', 'filterEnvTime') },
        { key: 'glide', params: pick('glide') },
        { key: 'bass', params: pick('subLevel', 'subOctave', 'lowBoost') },
        { key: 'punch', params: pick('punch') },
        { key: 'drive', params: pick('drive') },
      ],
      get: (id: string) => soundParamValue(sound, draft().soundParams, id),
      set: (id: string, v: number | undefined) => {
        const sp = (draft().soundParams ??= {});
        if (v === undefined) delete sp[id];
        else sp[id] = v;
        if (!Object.keys(sp).length) delete draft().soundParams;
      },
      onChange: () => store.update(() => undefined, 'sound'),
    };
  }

  function renderCursor() {
    const live = engine.isPlaying && engine.playMode === 'pattern';
    editor().setCursor(store.ui.writeKeys && !live ? cursor : null);
  }

  const unsub = store.subscribe((_s, kind) => {
    if (kind === 'sound') return;
    renderEditorPanel();
    renderToolbar();
    editor().render();
    renderSound();
    renderHint();
    renderCursor();
    if (kind === 'project') {
      renderPalette();
      relisten();
    }
  });

  const unsubPacks = onPacksChanged(() => renderSound());

  let wasListening = false;
  const unsubPos = engine.onPosition((beat, playing) => {
    renderCursor();
    const listening = engine.isListening;
    if (listening !== wasListening) {
      wasListening = listening;
      renderListenButton(); // Listen / Stop
    }
    const active = new Set(held.keys());
    if (!playing || engine.playMode !== 'pattern') {
      editor().setPlayhead(null);
      editor().setActive(active);
      return;
    }
    // While listening to a marked part the loop starts at 0, so move the playhead to that part.
    const offset = engine.isListening ? listenOffset() : 0;
    if (offset === null) {
      editor().setPlayhead(null);
      editor().setActive(active);
      return;
    }
    const at = beat + offset;
    editor().setPlayhead(at);
    for (const n of draft().notes) if (at >= n.start && at < n.start + n.duration) active.add(n.pitch);
    editor().setActive(active);
  });

  const editorHost = h('div', { class: 'studio__editor' });
  const el = h(
    'div',
    { class: 'page page--studio' },
    toolbarHost,
    fileInput,
    h(
      'div',
      { class: 'page__content' },
      statusHost,
      micNoticeHost,
      editorHost,
      // Right under the notes: how it sounds (palette + effects), then which instrument.
      Panel(t('studio.shaper'), [paletteHost], { class: 'panel--shaper' }),
      Panel(t('studio.sound'), [soundHost], { class: 'panel--sound' }),
    ),
  );
  renderEditorPanel();
  renderToolbar();
  renderSound();
  renderPalette();
  renderHint();
  renderCursor();
  requestAnimationFrame(() => editor().scrollToNotes());

  return {
    el,
    dispose: () => {
      unsub();
      unsubPos();
      unsubPacks();
      showPicker(null);
      window.removeEventListener('keydown', onKeyboard);
      window.removeEventListener('keyup', onKeyboard);
      window.removeEventListener('keydown', onUndoKey);
      held.forEach((_v, m) => engine.noteOff(draft().presetId, m));
      if (rec.kind === 'recording') rec.rec.cancel();
    },
  };
}

