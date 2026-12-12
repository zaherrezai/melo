import { h } from '../../components/dom';
import { Panel } from '../../components/Panel';
import { Button } from '../../components/Button';
import { MacroSlider } from '../../components/MacroSlider';
import { toast } from '../../components/Toast';
import { changeTempo, MAX_TEMPO, MIN_TEMPO } from '../../components/TransportBar';
import { LANGS, getLang, setLang, t, type Lang } from '../../i18n';
import { engine, trackPlays } from '../../audio/engine';
import { downloadBlob, exportMidi, exportWav } from '../../audio/export';
import { listMicrophones, micStatus, requestMicrophoneAccess, type MicStatus } from '../../detection/recorder';
import { MicNotice } from '../../components/MicNotice';
import { store, newProject, isProject } from '../../state/store';
import { PacksPanel } from './PacksPanel';
import { TRACK_COLORS, trackName } from '../arrange/Track';

export function SettingsPage(onLanguage: () => void): { el: HTMLElement; dispose: () => void } {
  const micHost = h('div', { class: 'stack' });
  let busy = false;

  async function renderMic(failed?: MicStatus) {
    const status = failed && failed !== 'ok' ? failed : await micStatus();
    if (status !== 'ok') {
      micHost.replaceChildren(MicNotice(status));
      return;
    }
    const mics = await listMicrophones();
    if (!mics.length) {
      micHost.replaceChildren(MicNotice('notfound'));
      return;
    }
    const select = h('select', { class: 'input', 'aria-label': t('settings.microphone') });
    select.append(h('option', { value: '' }, t('settings.micDefault')));
    mics.forEach((m, i) => select.append(h('option', { value: m.deviceId, selected: m.deviceId === store.ui.micId }, m.label || `${t('settings.microphone')} ${i + 1}`)));
    select.addEventListener('change', () => store.setUi({ micId: select.value || null }));
    const needsPermission = mics.some((m) => !m.label);
    micHost.replaceChildren(h('p', { class: 'hint' }, t('settings.micHint')), select);
    if (needsPermission)
      micHost.append(
        Button({
            label: t('settings.micAllow'),
            icon: 'mic',
            onClick: async () => {
              void renderMic(await requestMicrophoneAccess());
            },
          }),
      );
  }

  const songIsEmpty = () => !store.project.clips.length;

  async function doExportWav() {
    if (songIsEmpty()) return toast(t('toast.emptySong'), 'error');
    if (busy) return;
    busy = true;
    toast(t('settings.exporting'));
    try {
      engine.stop();
      downloadBlob(await exportWav(store.project), 'melo-song.wav');
      toast(t('toast.exported'));
    } catch (e) {
      console.error(e);
      toast(t('toast.exportFailed'), 'error');
    } finally {
      busy = false;
    }
  }

  function doExportMidi() {
    if (songIsEmpty()) return toast(t('toast.emptySong'), 'error');
    downloadBlob(exportMidi(store.project), 'melo-song.mid');
    toast(t('toast.exported'));
  }

  function exportProject() {
    downloadBlob(new Blob([JSON.stringify(store.project, null, 2)], { type: 'application/json' }), 'melo-project.json');
  }

  const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!isProject(data)) throw new Error('invalid');
      engine.stop();
      store.replaceProject(data);
      toast(t('toast.projectLoaded'));
    } catch {
      toast(t('toast.projectInvalid'), 'error');
    }
  });

  const langButtons = h(
    'div',
    { class: 'segmented' },
    LANGS.map((l) =>
      Button({
        label: l.label,
        active: getLang() === l.id,
        variant: getLang() === l.id ? 'primary' : 'subtle',
        onClick: () => {
          localStorage.setItem('melo.lang', l.id);
          setLang(l.id as Lang);
          onLanguage();
        },
      }),
    ),
  );

  const speed = MacroSlider({
    label: t('settings.speed'),
    low: t('settings.speed.low'),
    high: t('settings.speed.high'),
    value: store.project.tempo,
    min: MIN_TEMPO,
    max: MAX_TEMPO,
    step: 1,
    showValue: true,
    onInput: () => undefined,
    onChange: (v) => changeTempo(v),
  });

  // Rows to play: the same mute switch as in Arrange, as a simple list.
  const rowsHost = h('div', { class: 'pack-list' });
  function renderRows() {
    const tracks = store.project.tracks;
    const anySolo = tracks.some((tr) => tr.solo);
    rowsHost.replaceChildren(
      ...tracks.map((track, i) => {
        const plays = trackPlays(track, anySolo);
        return h(
          'div',
          { class: 'row-toggle', style: `--clip-color: ${TRACK_COLORS[track.kind]}` },
          h('span', { class: 'track__swatch' }),
          h('span', { class: 'row-toggle__name' }, trackName(track, i)),
          Button({
            label: plays ? t('settings.rowOn') : t('settings.rowOff'),
            icon: plays ? 'volume' : 'mute',
            variant: plays ? 'primary' : 'subtle',
            active: plays,
            onClick: () => {
              store.update(() => {
                if (plays && anySolo && track.solo) track.solo = false;
                else if (plays) track.muted = true;
                else {
                  track.muted = false;
                  if (anySolo) track.solo = true; // others are solo: join them so this row is heard
                }
              });
              renderRows();
            },
          }),
        );
      }),
    );
  }
  renderRows();

  const packs = PacksPanel();
  const el = h(
    'div',
    { class: 'page page--settings' },
    h(
      'div',
      { class: 'page__content settings-grid' },
      Panel(t('settings.microphone'), [micHost]),
      Panel(t('settings.rows'), [h('p', { class: 'hint' }, t('settings.rowsHint')), rowsHost]),
      packs.el,
      Panel(t('settings.speed'), [speed]),
      Panel(t('settings.save'), [
        h('p', { class: 'hint' }, t('settings.autosave')),
        h(
          'div',
          { class: 'button-row' },
          Button({ label: t('settings.exportProject'), icon: 'download', onClick: exportProject }),
          Button({ label: t('settings.importProject'), icon: 'upload', onClick: () => fileInput.click() }),
          Button({
            label: t('settings.newProject'),
            icon: 'file',
            variant: 'subtle',
            onClick: () => {
              if (!confirm(t('settings.newProjectConfirm'))) return;
              engine.stop();
              store.replaceProject(newProject());
            },
          }),
        ),
        fileInput,
      ]),
      Panel(t('settings.export'), [
        h(
          'div',
          { class: 'button-row' },
          Button({ label: t('settings.exportWav'), icon: 'download', variant: 'primary', onClick: () => void doExportWav() }),
          Button({ label: t('settings.exportMidi'), icon: 'note', onClick: doExportMidi }),
        ),
      ]),
      Panel(t('settings.language'), [langButtons]),
      Panel(t('settings.credits'), [h('p', { class: 'hint' }, t('settings.creditsText'))]),
    ),
  );
  void renderMic();
  return { el, dispose: packs.dispose };
}
