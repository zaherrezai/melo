import { h } from '../../components/dom';
import { Button } from '../../components/Button';
import { MacroSlider } from '../../components/MacroSlider';
import { icon as iconSvg } from '../../components/icons';
import { t } from '../../i18n';
import { defaultDetectSettings, type DetectMode, type DetectSettings } from '../../detection/settings';
import { MAX_SONG_SECONDS } from '../../detection/limits';

export interface DetectTunerProps {
  name: string; // file name, or "your recording"
  found: number; // notes found with these settings
  seconds: number; // length of the audio
  settings: DetectSettings;
  onFind: (s: DetectSettings) => void; // "Find again"
  onClose: () => void;
  /** Humming: the speed it was sung at, when it differs from the song's, with a button to use it. */
  speed?: { mine: number; song: number; onUse: () => void };
}

/**
 * Shown after notes were found in a file or recording: what kind of sound it is and the
 * note finder's settings (technical names under "Fine-tune"), then "Find again".
 * The model's output is kept, so trying other settings is quick.
 */
export function DetectTuner(p: DetectTunerProps): HTMLElement {
  const s: DetectSettings = { ...p.settings };
  const body = h('div', { class: 'tuner__body' });

  const modeChip = (mode: DetectMode, label: string) =>
    h(
      'button',
      {
        type: 'button',
        class: `chip${s.mode === mode ? ' is-active' : ''}`,
        'aria-pressed': String(s.mode === mode),
        onClick: () => {
          // A new kind of sound starts from its own good settings, keeping where in the file to start.
          Object.assign(s, defaultDetectSettings(mode), { fromSeconds: s.fromSeconds });
          render();
        },
      },
      label,
    );
  const engineChip = (engine: DetectSettings['engine'], label: string, tracker?: DetectSettings['tracker'], title?: string) => {
    const on = s.engine === engine && (engine !== 'tracker' || (s.tracker === 'crepe') === (tracker === 'crepe'));
    return h(
      'button',
      {
        type: 'button',
        class: `chip${on ? ' is-active' : ''}`,
        'aria-pressed': String(on),
        title,
        onClick: () => {
          s.engine = engine;
          if (engine === 'tracker') s.tracker = tracker ?? 'pyin';
          render();
        },
      },
      label,
    );
  };
  const tech = (text: string) => h('span', { class: 'advanced__tech' }, text);
  const toggle = (on: boolean, label: string, title: string, onClick: () => void) =>
    h('button', { type: 'button', class: `chip chip--small${on ? ' is-active' : ''}`, 'aria-pressed': String(on), title, onClick }, `${on ? '✓ ' : ''}${label}`);

  function render() {
    const usesModel = s.mode !== 'hum' || s.engine === 'model';
    const sliders: HTMLElement[] = [];
    if (p.seconds > 8)
      sliders.push(
        h('div', { class: 'tuner__row' }, tech('Start offset'),
          MacroSlider({ label: t('tune.from'), low: '0 s', high: `${Math.floor(p.seconds)} s`, value: s.fromSeconds, min: 0, max: Math.max(1, Math.floor(p.seconds - 2)), step: 1, showValue: true, onInput: (v) => (s.fromSeconds = v) })),
      );
    if (usesModel) {
      sliders.push(
        h('div', { class: 'tuner__row' }, tech('Onset threshold'),
          MacroSlider({ label: t('tune.onset'), low: t('tune.more'), high: t('tune.fewer'), value: s.onset, min: 0.05, max: 0.95, step: 0.05, onInput: (v) => (s.onset = v) })),
        h('div', { class: 'tuner__row' }, tech('Frame (note) threshold'),
          MacroSlider({ label: t('tune.frame'), low: t('tune.longer'), high: t('tune.shorter'), value: s.frame, min: 0.05, max: 0.9, step: 0.05, onInput: (v) => (s.frame = v) })),
        h('div', { class: 'tuner__row' }, tech('Minimum note length (ms)'),
          MacroSlider({ label: t('tune.minNote'), low: t('tune.shortToo'), high: t('tune.onlyLong'), value: s.minNoteMs, min: 12, max: 400, step: 2, showValue: true, onInput: (v) => (s.minNoteMs = v) })),
        h('div', { class: 'tuner__row' }, tech('Minimum amplitude'),
          MacroSlider({ label: t('tune.loudness'), low: t('tune.quietToo'), high: t('tune.onlyLoud'), value: s.minLoudness, min: 0, max: 0.6, step: 0.02, onInput: (v) => (s.minLoudness = v) })),
      );
    }
    body.replaceChildren(
      h('div', { class: 'chips', role: 'group', 'aria-label': t('tune.kind') }, modeChip('hum', t('detect.hum')), modeChip('songMelody', t('detect.songMelody')), modeChip('song', t('detect.song'))),
      s.mode === 'hum'
        ? h('div', { class: 'chips', role: 'group', 'aria-label': t('tune.engine') }, engineChip('tracker', t('tune.quick'), 'pyin'), engineChip('tracker', t('tune.exact'), 'crepe', t('tune.exactHint')), engineChip('model', t('tune.detailed')))
        : h('p', { class: 'hint' }, t('tune.songPart', { s: MAX_SONG_SECONDS })),
      s.mode === 'hum'
        ? h(
            'div',
            { class: 'chips', role: 'group' },
            toggle(s.inKey ?? true, t('tune.inKey'), t('tune.inKeyHint'), () => ((s.inKey = !(s.inKey ?? true)), p.onFind({ ...s }))),
            toggle(s.findSpeed ?? true, t('tune.findSpeed'), t('tune.findSpeedHint'), () => ((s.findSpeed = !(s.findSpeed ?? true)), p.onFind({ ...s }))),
          )
        : '',
      p.speed && s.mode === 'hum'
        ? h('div', { class: 'button-row' }, h('span', { class: 'hint' }, t('tune.speedDiff', { mine: p.speed.mine, song: p.speed.song })), Button({ label: t('beat.useSpeed', { n: p.speed.mine }), variant: 'primary', onClick: p.speed.onUse }))
        : '',
      h('details', { class: 'tuner__fine', open: true }, h('summary', {}, t('tune.fine')), h('p', { class: 'hint' }, t('tune.fineHint')), h('div', { class: 'tuner__grid' }, ...sliders)),
      h(
        'div',
        { class: 'button-row' },
        Button({ label: t('tune.again'), icon: 'loop', variant: 'primary', onClick: () => p.onFind({ ...s }) }),
        Button({ label: t('tune.reset'), icon: 'undo', onClick: () => (Object.assign(s, defaultDetectSettings(s.mode)), render()) }),
        Button({ label: t('mic.close'), variant: 'subtle', onClick: p.onClose }),
      ),
    );
  }
  render();

  return h(
    'div',
    { class: 'notice tuner' },
    h('span', { class: 'notice__icon', html: iconSvg('note') }),
    h('div', { class: 'notice__text' }, h('strong', {}, t('tune.found', { n: p.found, name: p.name })), body),
  );
}
