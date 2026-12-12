import { h } from '../../components/dom';
import { Toolbar, type ToolbarGroupDef } from '../../components/Toolbar';
import { Panel } from '../../components/Panel';
import { MacroSlider } from '../../components/MacroSlider';
import { PresetCard } from '../../components/PresetCard';
import { PitchGroup } from '../../components/PitchGroup';
import { toast } from '../../components/Toast';
import { t, type TextKey } from '../../i18n';
import { engine } from '../../audio/engine';
import { PRESETS } from '../../audio/instruments';
import presets from '../../audio/presets.json';
import { startRecording, type Recording } from '../../detection/recorder';
import { store, newPattern } from '../../state/store';
import { EFFECT_KEYS, BEATS_PER_BAR, type Effects } from '../../models';
import { PianoKeyboard } from './PianoKeyboard';
import { PianoRoll } from './PianoRoll';

const ROLL_LOW = 36; // C2
const ROLL_HIGH = 84; // C6
const KEYS_LOW = 48; // C3
const KEYS_HIGH = 84; // C6
const MAX_BARS = 8;
const MAX_RECORD_SECONDS = 30;

type RecState = { kind: 'idle' } | { kind: 'recording'; rec: Recording; startedAt: number } | { kind: 'detecting'; pct: number };

export function StudioPage(): { el: HTMLElement; dispose: () => void } {
  let rec: RecState = { kind: 'idle' };
  const draft = () => store.project.draft;

  const roll = PianoRoll({
    low: ROLL_LOW,
    high: ROLL_HIGH,
    getPattern: draft,
    getTool: () => store.ui.tool,
    onPreview: (m) => void engine.playNote(draft().presetId, m, 0.5),
    onCommit: () => store.update(() => undefined),
  });
  const keyboard = PianoKeyboard({
    low: KEYS_LOW,
    high: KEYS_HIGH,
    onDown: (m) => void engine.noteOn(draft().presetId, m),
    onUp: (m) => engine.noteOff(draft().presetId, m),
  });

  const toolbarHost = h('div', { class: 'page__bar' });
  const statusHost = h('div', { class: 'studio__status' });
  const soundHost = h('div', { class: 'preset-grid' });
  const effectsHost = h('div', { class: 'stack' });
  const emptyHint = h('p', { class: 'hint' }, t('studio.empty'));

  // ---- actions ----
  async function toggleRecord() {
    if (rec.kind === 'recording') return finishRecording();
    if (rec.kind === 'detecting') return;
    engine.stop();
    try {
      const r = await startRecording(store.ui.micId);
      rec = { kind: 'recording', rec: r, startedAt: performance.now() };
      renderToolbar();
      meterLoop();
    } catch (e) {
      const name = (e as Error)?.name;
      toast(name === 'NotAllowedError' || name === 'SecurityError' ? t('toast.micDenied') : t('toast.micUnsupported'), 'error');
    }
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
      // Loaded on demand: the note-finding model is large.
      const { detectNotes } = await import('../../detection/basicPitch');
      const result = await detectNotes(audio, store.project.tempo, (pct) => {
        rec = { kind: 'detecting', pct };
        renderStatus();
      });
      if (!result.notes.length) toast(t('toast.noNotesFound'), 'error');
      else {
        store.update(() => {
          draft().notes = result.notes;
          draft().bars = result.bars;
        });
        roll.scrollToNotes();
      }
    } catch (e) {
      console.error(e);
      toast(t('toast.detectFailed'), 'error');
    } finally {
      rec = { kind: 'idle' };
      renderToolbar();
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

  function shiftPitch(dir: -1 | 1) {
    const step = presets.pitchStep * dir;
    const notes = draft().notes;
    if (!notes.length) return;
    const lo = Math.min(...notes.map((n) => n.pitch));
    const hi = Math.max(...notes.map((n) => n.pitch));
    if (lo + step < ROLL_LOW || hi + step > ROLL_HIGH) return;
    store.update(() => notes.forEach((n) => (n.pitch += step)));
    void engine.playNote(draft().presetId, (dir > 0 ? hi : lo) + step, 0.5);
  }

  function setBars(bars: number) {
    const b = Math.max(1, Math.min(MAX_BARS, bars));
    store.update(() => {
      const d = draft();
      d.bars = b;
      const limit = b * BEATS_PER_BAR;
      d.notes = d.notes.filter((n) => n.start < limit);
      d.notes.forEach((n) => (n.duration = Math.min(n.duration, limit - n.start)));
    });
  }

  function save(asNew: boolean) {
    const d = draft();
    if (!d.notes.length) return toast(t('toast.noNotes'), 'error');
    const sourceId = store.project.draftSourceId;
    const existing = !asNew && sourceId ? store.project.patterns.find((p) => p.id === sourceId) : undefined;
    store.update((p) => {
      const copy = structuredClone(d);
      if (existing) {
        Object.assign(existing, { notes: copy.notes, bars: copy.bars, presetId: copy.presetId, effects: copy.effects });
        // Clips share these notes, so their length follows the clip.
        p.clips.filter((c) => c.patternId === existing.id).forEach((c) => (c.length = copy.bars));
      } else {
        const name = `${t('studio.melody')} ${p.patterns.length + 1}`;
        const pattern = { ...copy, id: newPattern().id, name };
        p.patterns.push(pattern);
        p.draftSourceId = pattern.id;
      }
    });
    toast(existing ? t('toast.clipUpdated') : t('toast.clipSaved'));
  }

  function newDraft() {
    store.update((p) => {
      const keep = p.draft;
      p.draft = { ...newPattern(), presetId: keep.presetId, effects: { ...keep.effects } };
      p.draftSourceId = null;
    });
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
          { id: 'draw', icon: 'pencil', label: t('studio.draw'), active: tool === 'draw', onClick: () => store.setUi({ tool: 'draw' }) },
          { id: 'erase', icon: 'eraser', label: t('studio.erase'), active: tool === 'erase', onClick: () => store.setUi({ tool: 'erase' }) },
        ],
      },
      PitchGroup(shiftPitch, busy || !d.notes.length),
      {
        id: 'length',
        low: true,
        items: [
          { id: 'shorter', icon: 'minus', label: t('studio.shorter'), onClick: () => setBars(d.bars - 1), disabled: d.bars <= 1 },
          { id: 'longer', icon: 'plus', label: t('studio.longer'), onClick: () => setBars(d.bars + 1), disabled: d.bars >= MAX_BARS },
          { id: 'clear', icon: 'trash', label: t('studio.clear'), onClick: () => store.update(() => (draft().notes = [])), disabled: !d.notes.length },
        ],
        content: [h('span', { class: 'tb-value tb-value--wide' }, t('studio.bars', { n: d.bars }))],
      },
      {
        id: 'more',
        low: true,
        items: [
          { id: 'new', icon: 'sparkle', label: t('studio.newDraft'), onClick: newDraft },
          { id: 'openRecording', icon: 'upload', label: t('studio.openRecording'), onClick: () => fileInput.click(), disabled: busy },
          ...(editing ? [{ id: 'saveNew', icon: 'copy', label: t('studio.saveNew'), onClick: () => save(true) }] : []),
        ],
      },
      {
        id: 'save',
        end: true,
        items: [{ id: 'save', icon: 'save', label: editing ? t('studio.update') : t('studio.save'), showLabel: true, tone: 'accent', onClick: () => save(false), disabled: busy }],
      },
    ];
    toolbarHost.replaceChildren(Toolbar(groups));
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

  function renderSound() {
    const selected = draft().presetId;
    soundHost.replaceChildren(
      ...PRESETS.map((preset) =>
        PresetCard({
          name: t(`preset.${preset.id}` as TextKey),
          icon: preset.icon,
          selected: preset.id === selected,
          onSelect: () => store.update(() => (draft().presetId = preset.id)),
          onPreview: () => void engine.previewPreset(preset.id),
        }),
      ),
    );
  }

  function renderEffects() {
    effectsHost.replaceChildren(...effectSliders(draft().effects, () => store.update(() => undefined, 'sound')));
  }

  function renderAll() {
    renderToolbar();
    roll.render();
    renderSound();
    renderEffects();
    emptyHint.hidden = draft().notes.length > 0;
  }

  const unsub = store.subscribe((_s, kind) => {
    if (kind === 'sound') return;
    renderToolbar();
    roll.render();
    renderSound();
    emptyHint.hidden = draft().notes.length > 0;
    if (kind === 'project') renderEffects();
  });

  const unsubPos = engine.onPosition((beat, playing) => {
    if (!playing || engine.playMode !== 'pattern') {
      roll.setPlayhead(null);
      keyboard.setActive(new Set());
      return;
    }
    roll.setPlayhead(beat);
    keyboard.setActive(new Set(draft().notes.filter((n) => beat >= n.start && beat < n.start + n.duration).map((n) => n.pitch)));
  });

  const el = h(
    'div',
    { class: 'page page--studio' },
    toolbarHost,
    fileInput,
    h(
      'div',
      { class: 'page__content' },
      statusHost,
      Panel(t('studio.melody'), [emptyHint, roll.el, h('div', { class: 'keyboard-wrap', 'aria-label': t('studio.keyboard') }, keyboard.el)], { class: 'panel--melody' }),
      h('div', { class: 'studio__bottom' }, Panel(t('studio.sound'), [soundHost]), Panel(t('studio.effects'), [effectsHost])),
    ),
  );
  renderAll();
  requestAnimationFrame(() => roll.scrollToNotes());

  return {
    el,
    dispose: () => {
      unsub();
      unsubPos();
      if (rec.kind === 'recording') rec.rec.cancel();
    },
  };
}

/** The four effect sliders. Shared by Studio, row settings and clip settings. */
export function effectSliders(effects: Effects, onChange: () => void, disabled = false): HTMLElement[] {
  return EFFECT_KEYS.map((key) =>
    MacroSlider({
      label: t(`effect.${key}` as TextKey),
      low: t(`effect.${key}.low` as TextKey),
      high: t(`effect.${key}.high` as TextKey),
      value: effects[key],
      disabled,
      onInput: (v) => {
        effects[key] = v;
        onChange();
      },
    }),
  );
}
