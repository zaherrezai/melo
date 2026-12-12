import { h } from './dom';
import { Toolbar } from './Toolbar';
import { IconButton } from './IconButton';
import { t } from '../i18n';
import { engine } from '../audio/engine';
import { store, type Tab } from '../state/store';

export const MIN_TEMPO = 50;
export const MAX_TEMPO = 200;
const TEMPO_STEP = 5;

export function changeTempo(next: number): void {
  const tempo = Math.max(MIN_TEMPO, Math.min(MAX_TEMPO, Math.round(next)));
  store.update((p) => (p.tempo = tempo));
}

/**
 * The single shared top bar: app name + tabs + playback + speed.
 * Every tab uses this same component: <TransportBar active="...">.
 */
export function TransportBar(active: Tab): HTMLElement {
  const playing = engine.isPlaying;
  const mode = active === 'studio' ? 'pattern' : 'song';
  const tempo = store.project.tempo;

  const tabs = (['studio', 'arrange', 'settings'] as Tab[]).map((tab) => ({
    id: tab,
    label: t(`tab.${tab}`),
    icon: tab === 'studio' ? 'mic' : tab === 'arrange' ? 'layers' : 'gear',
    showLabel: true,
    active: tab === active,
    onClick: () => {
      if (tab === active) return;
      engine.stop();
      store.setUi({ tab, selection: null });
    },
  }));

  const tempoValue = h('span', { class: 'tb-value', title: t('transport.speed') }, String(tempo));

  const bar = Toolbar(
    [
      { id: 'tabs', items: tabs },
      {
        id: 'play',
        bare: true,
        items: [
          {
            id: 'play',
            icon: playing ? 'pause' : 'play',
            label: playing ? t('transport.pause') : t('transport.play'),
            primary: true,
            tone: 'accent',
            onClick: () => (playing && engine.playMode === mode ? engine.pause() : void engine.play(mode)),
          },
        ],
      },
      {
        id: 'transport',
        items: [
          { id: 'toStart', icon: 'toStart', label: t('transport.backToStart'), onClick: () => engine.backToStart() },
          { id: 'loop', icon: 'loop', label: t('transport.loop'), active: store.project.loop, onClick: () => store.update((p) => (p.loop = !p.loop)) },
        ],
      },
      {
        id: 'speed',
        low: true, // on small screens the speed is changed in Settings
        content: [
          IconButton({ icon: 'minus', label: t('transport.slower'), onClick: () => changeTempo(store.project.tempo - TEMPO_STEP) }),
          tempoValue,
          IconButton({ icon: 'plus', label: t('transport.faster'), onClick: () => changeTempo(store.project.tempo + TEMPO_STEP) }),
        ],
      },
    ],
    'transport',
  );
  bar.prepend(h('div', { class: 'brand' }, h('span', { class: 'brand__dot' }), h('span', { class: 'brand__name' }, t('app.name'))));
  return bar;
}
