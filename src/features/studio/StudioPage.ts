import { h } from '../../components/dom';
import { Toolbar, type ToolbarGroupDef } from '../../components/Toolbar';
import { Panel } from '../../components/Panel';
import { MacroSlider } from '../../components/MacroSlider';
import { PresetCard } from '../../components/PresetCard';
import { PitchGroup } from '../../components/PitchGroup';
import { toast } from '../../components/Toast';
import { t, type TextKey } from '../../i18n';
import { engine } from '../../audio/engine';
import { isDrumSound, getSound, listSounds, soundParamsFor, soundParamValue, SOUND_CATEGORIES, type SoundCategory } from '../../audio/instruments';
import { isPresetActive, presetsFor } from '../../audio/soundPresets';
import { onPacksChanged } from '../../audio/packs';
import { categoryName, soundName, soundPresetName } from '../../i18n/names';
import { icon as iconSvg } from '../../components/icons';
import presets from '../../audio/presets.json';
import { micErrorStatus, micStatus, startRecording, type MicStatus, type Recording } from '../../detection/recorder';
import { MicNotice } from '../../components/MicNotice';
import { PaletteControls } from '../../components/PaletteControls';
import { Button } from '../../components/Button';
import { store, newPattern } from '../../state/store';
import { EFFECT_KEYS, BEATS_PER_BAR, uid, type Clip, type Effects, type Note, type Pattern } from '../../models';
import { PianoRoll } from './PianoRoll';
import { BeatGrid } from './BeatGrid';
import { DRUM_KEYS, DRUM_LANES } from '../../audio/drums';
import { BEATS } from '../../audio/beats';
import { newTrack } from '../../state/store';
import { trackName } from '../arrange/Track';
import { PluginSlots } from '../../components/PluginSlots';
import { AdvancedPanel } from '../../components/AdvancedPanel';
import { ECHO, GRIT, SPACE, TONE } from '../../audio/plugins/builtin';
import { resolveEffectParams } from '../../audio/effects';

const ROLL_LOW = 36; // C2
const ROLL_HIGH = 84; // C6
const MAX_BARS = 8;
const MAX_RECORD_SECONDS = 30;
const GRID = 0.25;
const UNDO_LIMIT = 50;
const MAX_ROWS = 4; // same limit as the Arrange tab

/** Computer keys -> semitones above the current base note (physical key positions, so QWERTZ works too). */
const KEY_SEMITONES: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9,
  KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
};

type RecState = { kind: 'idle' } | { kind: 'recording'; rec: Recording; startedAt: number } | { kind: 'detecting'; pct: number };
type Snapshot = { notes: Note[]; bars: number };

export function StudioPage(): { el: HTMLElement; dispose: () => void } {
  let rec: RecState = { kind: 'idle' };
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
        baseNote = Math.max(ROLL_LOW, Math.min(ROLL_HIGH - 12, baseNote + (e.code === 'KeyX' ? 12 : -12)));
        renderHint();
      }
      return;
    }
    const semi = KEY_SEMITONES[e.code];
    if (semi === undefined) return;
    e.preventDefault();
    const m = baseNote + semi;
    if (m > ROLL_HIGH) return;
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

  const roll = PianoRoll({
    low: ROLL_LOW,
    high: ROLL_HIGH,
    getPattern: draft,
    getTool: () => store.ui.tool,
    onPreview: (m) => void engine.playNote(draft().presetId, m, 0.5),
    onCommit: () => commit(),
    onKeyDown: keyDown,
    onKeyUp: keyUp,
  });

  const beatGrid = BeatGrid({
    getPattern: () => draft(),
    onPreview: (m) => void engine.playNote(draft().presetId, m, 0.25),
    onCommit: () => commit(),
  });
  /** The note editor in use: the beat grid for drum kits, the piano roll for everything else. */
  const editor = () => (drums() ? beatGrid : roll);

  const toolbarHost = h('div', { class: 'page__bar' });
  const statusHost = h('div', { class: 'studio__status' });
  const micNoticeHost = h('div', { class: 'studio__notice' });
  const soundHost = h('div', { class: 'stack' });
  const stylesHost = h('div', { class: 'chips' });
  let soundCategory: SoundCategory | 'all' = 'all';
  const effectsHost = h('div', { class: 'stack' });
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
      const r = await startRecording(store.ui.micId);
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
    await detectFrom(() => r.stop());
  }

  /** A saved recording (e.g. a voice memo) can be used instead of the live microphone. */
  const fileInput = h('input', { type: 'file', accept: 'audio/*', hidden: true });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || rec.kind !== 'idle') return;
    void detectFrom(async () => {
      const ctx = new AudioContext();
      try {
        return await ctx.decodeAudioData(await file.arrayBuffer());
      } finally {
        void ctx.close();
      }
    });
  });

  async function detectFrom(getAudio: () => Promise<AudioBuffer>) {
    engine.stop();
    rec = { kind: 'detecting', pct: 0 };
    renderToolbar();
    try {
      const audio = await getAudio();
      // Loaded on demand: the note-finding code is large.
      const { detectNotes } = await import('../../detection/basicPitch');
      const result = await detectNotes(audio, store.project.tempo, (pct) => {
        rec = { kind: 'detecting', pct };
        renderStatus();
      });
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
        // The hum itself becomes a sound too ("My voice").
        if (result.raw) {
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

  /** Moves a melody by whole octaves so every note is visible on the grid. */
  function fitIntoRange(notes: Note[]) {
    const lo = Math.min(...notes.map((n) => n.pitch));
    const hi = Math.max(...notes.map((n) => n.pitch));
    let shift = 0;
    while (lo + shift < ROLL_LOW) shift += 12;
    while (hi + shift > ROLL_HIGH && lo + shift - 12 >= ROLL_LOW) shift -= 12;
    notes.forEach((n) => (n.pitch = Math.max(ROLL_LOW, Math.min(ROLL_HIGH, n.pitch + shift))));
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
    if (lo + step < ROLL_LOW || hi + step > ROLL_HIGH) return;
    commit(() => notes.forEach((n) => (n.pitch += step)));
    void engine.playNote(draft().presetId, (dir > 0 ? hi : lo) + step, 0.5);
  }

  function setBars(bars: number) {
    const b = Math.max(1, Math.min(MAX_BARS, bars));
    cursor = Math.min(cursor, b * BEATS_PER_BAR);
    commit(() => {
      const d = draft();
      d.bars = b;
      const limit = b * BEATS_PER_BAR;
      d.notes = d.notes.filter((n) => n.start < limit);
      d.notes.forEach((n) => (n.duration = Math.min(n.duration, limit - n.start)));
    });
  }

  function clearNotes() {
    cursor = 0;
    commit(() => (draft().notes = []));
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
        Object.assign(existing, { notes: copy.notes, bars: copy.bars, presetId: copy.presetId, soundParams: copy.soundParams, effects: copy.effects });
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
    const wantKind = category === 'drums' ? 'drums' : category === 'bass' ? 'bass' : 'melody';
    let index = p.tracks.findIndex((tr) => tr.kind === wantKind);
    if (index < 0 && wantKind === 'drums') {
      // No drum row yet: add one if there is room, else use the last row.
      if (p.tracks.length < MAX_ROWS) store.update((proj) => proj.tracks.push(newTrack('drums', '')));
      index = store.project.tracks.length - 1;
    }
    index = Math.max(0, index);
    const track = p.tracks[index];
    if (!track) return;
    const start = Math.max(0, ...p.clips.filter((c) => c.trackId === track.id).map((c) => c.start + c.length));
    const clip: Clip = { id: uid('c'), trackId: track.id, patternId: pattern.id, start, length: pattern.bars, transpose: 0, slide: { mode: 'off', length: 0.3 } };
    store.update((proj) => {
      if (!proj.clips.some((c) => c.trackId === track.id)) track.effects = { ...pattern.effects };
      proj.clips.push(clip);
    });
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
        id: 'record',
        bare: true,
        items: [
          {
            id: 'record',
            icon: rec.kind === 'recording' ? 'stop' : 'mic',
            label: rec.kind === 'recording' ? t('studio.stopRecording') : t('studio.record'),
            primary: true,
            tone: 'record',
            disabled: rec.kind === 'detecting',
            onClick: () => void toggleRecord(),
          },
        ],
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
        content: [h('span', { class: 'tb-value tb-value--wide' }, t('studio.bars', { n: d.bars }))],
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
    // Drums: no humming, no higher/lower, and the beat grid needs no draw/erase tools.
    const hiddenForDrums = new Set(['record', 'pitch', 'draw', 'erase', 'openRecording']);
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
    const keys = t('studio.keysHint', { note: `C${Math.floor(baseNote / 12) - 1}` });
    hintHost.textContent = draft().notes.length ? keys : `${t('studio.empty')} ${keys}`;
  }

  /** Ready-made beats: fill the grid (a fill only changes the last bar). */
  function applyBeat(id: string) {
    const beat = BEATS.find((b) => b.id === id);
    if (!beat) return;
    commit(() => {
      const d = draft();
      const stepsPerBar = BEATS_PER_BAR / GRID;
      const firstBar = beat.lastBar ? d.bars - 1 : 0;
      d.notes = d.notes.filter((n) => n.start < firstBar * BEATS_PER_BAR);
      for (let bar = firstBar; bar < d.bars; bar++) {
        for (const lane of DRUM_LANES) {
          const steps = beat.lanes[lane.id];
          if (!steps) continue;
          [...steps].forEach((c, i) => {
            if (c === '.' || i >= stepsPerBar) return;
            d.notes.push({ id: uid('n'), pitch: lane.pitch, start: (bar * stepsPerBar + i) * GRID, duration: GRID, velocity: c === 'o' ? 0.45 : 0.9 });
          });
        }
      }
    });
    if (!engine.isPlaying) void engine.play('pattern');
  }

  /** The note panel: piano roll for melodies, beat grid (+ ready-made beats) for drums. */
  let editorMode: 'melody' | 'drums' | null = null;
  function renderEditorPanel() {
    const mode = drums() ? 'drums' : 'melody';
    if (mode === editorMode) return;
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
    editorHost.replaceChildren(Panel(mode === 'drums' ? t('studio.beat') : t('studio.melody'), children, { class: 'panel--melody' }));
    editor().render();
    requestAnimationFrame(() => editor().scrollToNotes());
  }

  function renderSound() {
    const d = draft();
    const all = listSounds();
    const used = SOUND_CATEGORIES.filter((c) => all.some((x) => x.category === c));
    if (soundCategory !== 'all' && !used.includes(soundCategory)) soundCategory = 'all';
    const chip = (label: string, active: boolean, onClick: () => void) =>
      h('button', { type: 'button', class: `chip${active ? ' is-active' : ''}`, 'aria-pressed': String(active), onClick }, label);

    const categories = h(
      'div',
      { class: 'chips', role: 'group', 'aria-label': t('studio.soundKinds') },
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
            onSelect: () => {
              // Melody notes and drum hits do not mix: keep the current work as a clip and start fresh.
              const switching = drums() !== (sound.category === 'drums');
              if (switching && draft().notes.length) {
                if (save(false, true)) toast(t('toast.keptAsClip'));
                newDraft();
              }
              store.update(() => {
                if (draft().presetId !== sound.id) {
                  delete draft().soundParams; // styles belong to one sound
                  delete draft().effects.palette; // a new sound starts with every palette dot in the middle
                }
                draft().presetId = sound.id;
              });
            },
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

  function renderPalette() {
    const listening = engine.isPlaying && engine.playMode === 'pattern';
    paletteHost.replaceChildren(
      h('p', { class: 'hint' }, t('palette.hint')),
      PaletteControls(draft().effects, () => store.update(() => undefined, 'sound'), [
        Button({
          label: listening ? t('palette.stopLoop') : t('palette.loop'),
          icon: listening ? 'pause' : 'loop',
          variant: 'primary',
          disabled: !draft().notes.length,
          onClick: () => {
            if (engine.isPlaying && engine.playMode === 'pattern') engine.pause();
            else {
              if (!store.project.loop) store.update((p) => (p.loop = true));
              void engine.play('pattern');
            }
          },
        }),
      ]),
    );
  }

  function renderEffects() {
    const d = draft();
    d.plugins ??= [];
    effectsHost.replaceChildren(
      ...effectSliders(d.effects, () => store.update(() => undefined, 'sound')),
      PluginSlots(d.plugins, (structural) => store.update(() => undefined, structural ? 'project' : 'sound')),
    );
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
      renderEffects();
      renderPalette();
    }
  });

  const unsubPacks = onPacksChanged(() => renderSound());

  let wasListening = false;
  const unsubPos = engine.onPosition((beat, playing) => {
    renderCursor();
    const listening = playing && engine.playMode === 'pattern';
    if (listening !== wasListening) {
      wasListening = listening;
      renderPalette(); // the loop button shows Listen / Stop
    }
    const active = new Set(held.keys());
    if (!playing || engine.playMode !== 'pattern') {
      editor().setPlayhead(null);
      editor().setActive(active);
      return;
    }
    editor().setPlayhead(beat);
    for (const n of draft().notes) if (beat >= n.start && beat < n.start + n.duration) active.add(n.pitch);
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
      h('div', { class: 'studio__bottom' }, Panel(t('studio.sound'), [soundHost]), Panel(t('palette.title'), [paletteHost]), Panel(t('studio.effects'), [effectsHost])),
    ),
  );
  renderEditorPanel();
  renderToolbar();
  renderSound();
  renderEffects();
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
      window.removeEventListener('keydown', onKeyboard);
      window.removeEventListener('keyup', onKeyboard);
      window.removeEventListener('keydown', onUndoKey);
      held.forEach((_v, m) => engine.noteOff(draft().presetId, m));
      if (rec.kind === 'recording') rec.rec.cancel();
    },
  };
}

/** The four effect sliders plus their closed "Advanced" panel. Shared by Studio, row settings and clip settings. */
export function effectSliders(effects: Effects, onChange: () => void, disabled = false, withPalette = false): HTMLElement[] {
  const adv = AdvancedPanel(
    [SPACE, ECHO, GRIT, TONE].map((plugin) => ({
      plugin,
      get: (id: string) => resolveEffectParams(effects)[`${plugin.name}.${id}`],
      set: (id: string, v: number) => {
        (effects.advanced ??= {})[`${plugin.name}.${id}`] = v;
        onChange();
      },
    })),
    () => {
      delete effects.advanced;
      onChange();
    },
  );
  const sliders = EFFECT_KEYS.map((key) =>
    MacroSlider({
      label: t(`effect.${key}` as TextKey),
      low: t(`effect.${key}.low` as TextKey),
      high: t(`effect.${key}.high` as TextKey),
      value: effects[key],
      disabled,
      onInput: (v) => {
        effects[key] = v;
        adv.refresh();
        onChange();
      },
    }),
  );
  // Rows and clips also get the Sound Palette (Studio shows it in its own panel).
  const palette = withPalette
    ? [h('h3', { class: 'label' }, t('palette.title')), PaletteControls(effects, () => onChange())]
    : [];
  return [...sliders, adv.el, ...palette];
}
