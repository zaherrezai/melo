import { hasBackup, restoreBackup } from '../../state/safeStart';
import { h } from '../../components/dom';
import { Panel } from '../../components/Panel';
import { Button } from '../../components/Button';
import { MacroSlider } from '../../components/MacroSlider';
import { toast } from '../../components/Toast';
import { changeTempo, MAX_TEMPO, MIN_TEMPO } from '../../components/TransportBar';
import { LANGS, getLang, setLang, t, type Lang } from '../../i18n';
import { engine } from '../../audio/engine';
import { downloadBlob, exportMidi, exportMp3, exportWav } from '../../audio/export';
import { listMicrophones, micStatus, requestMicrophoneAccess, type MicStatus } from '../../detection/recorder';
import { MicNotice } from '../../components/MicNotice';
import { store, newProject, isProject } from '../../state/store';
import { PacksPanel } from './PacksPanel';

const BEFORE_DEMO = 'melo.project.beforeDemo';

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
  let mp3Kbps: 192 | 320 = localStorage.getItem('melo.mp3kbps') === '192' ? 192 : 320;
  const kbpsSelect = h(
    'select',
    { class: 'input input--auto', 'aria-label': t('settings.mp3Quality'), title: t('settings.mp3Quality') },
    h('option', { value: '320', selected: mp3Kbps === 320 }, '320 kbps'),
    h('option', { value: '192', selected: mp3Kbps === 192 }, '192 kbps'),
  ) as HTMLSelectElement;
  kbpsSelect.addEventListener('change', () => {
    mp3Kbps = kbpsSelect.value === '192' ? 192 : 320;
    localStorage.setItem('melo.mp3kbps', String(mp3Kbps));
  });

  async function doExportWav(format: 'wav' | 'mp3' = 'wav') {
    if (songIsEmpty()) return toast(t('toast.emptySong'), 'error');
    if (busy) return;
    busy = true;
    toast(t('settings.exporting'));
    try {
      engine.stop();
      if (format === 'mp3') downloadBlob(await exportMp3(store.project, mp3Kbps), 'melo-song.mp3');
      else downloadBlob(await exportWav(store.project), 'melo-song.wav');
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

  /** The demo song replaces the project, so the user's own song is kept here until they go back to it. */
  async function loadDemo() {
    engine.stop();
    const hasOwn = store.project.clips.length > 0 || store.project.draft.notes.length > 0;
    if (hasOwn && !store.project.patterns.some((p) => p.id.startsWith('demo_'))) localStorage.setItem(BEFORE_DEMO, JSON.stringify(store.project));
    const { demoSong } = await import('../../demo/demoSong');
    store.replaceProject(demoSong());
    store.setUi({ tab: 'arrange' });
    toast(t('toast.demoLoaded'));
  }

  function backToMine() {
    try {
      const data = JSON.parse(localStorage.getItem(BEFORE_DEMO) ?? 'null');
      if (!isProject(data)) throw new Error('invalid');
      engine.stop();
      store.replaceProject(data);
      localStorage.removeItem(BEFORE_DEMO);
      toast(t('toast.projectLoaded'));
    } catch {
      toast(t('toast.projectInvalid'), 'error');
    }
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

  const packs = PacksPanel();
  const el = h(
    'div',
    { class: 'page page--settings' },
    h(
      'div',
      { class: 'page__content settings-grid' },
      Panel(t('settings.microphone'), [micHost]),
      packs.el,
      Panel(t('settings.speed'), [speed]),
      Panel(t('settings.save'), [
        h('p', { class: 'hint' }, t('settings.autosave')),
        h(
          'div',
          { class: 'button-row' },
          Button({ label: t('settings.exportProject'), icon: 'download', onClick: exportProject }),
          Button({ label: t('settings.importProject'), icon: 'upload', onClick: () => fileInput.click() }),
          Button({ label: t('settings.demoSong'), icon: 'play', variant: 'subtle', onClick: loadDemo }),
          localStorage.getItem(BEFORE_DEMO) ? Button({ label: t('settings.backToMine'), icon: 'undo', variant: 'subtle', onClick: backToMine }) : null,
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
        hasBackup()
          ? h(
              'div',
              { class: 'button-row' },
              h('span', { class: 'hint' }, t('safe.backupHint')),
              Button({
                label: t('safe.restore'),
                icon: 'upload',
                variant: 'subtle',
                onClick: () => {
                  engine.stop();
                  toast(restoreBackup() ? t('safe.restored') : t('safe.restoreFailed'), 'info');
                },
              }),
            )
          : null,
        fileInput,
      ]),
      Panel(t('settings.export'), [
        h(
          'div',
          { class: 'button-row' },
          Button({ label: t('settings.exportMp3'), icon: 'download', variant: 'primary', onClick: () => void doExportWav('mp3') }),
          kbpsSelect,
          Button({ label: t('settings.exportWav'), icon: 'download', onClick: () => void doExportWav() }),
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
