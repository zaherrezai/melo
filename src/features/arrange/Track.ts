import { h } from '../../components/dom';
import { IconButton } from '../../components/IconButton';
import type { Track as TrackModel, TrackKind } from '../../models';
import { t } from '../../i18n';

export const TRACK_COLORS: Record<TrackKind, string> = {
  melody: 'var(--color-track-melody)',
  bass: 'var(--color-track-bass)',
  row3: 'var(--color-track-3)',
  row4: 'var(--color-track-4)',
  drums: 'var(--color-track-drums)',
};

export function trackName(track: TrackModel, index: number): string {
  if (track.name) return track.name;
  if (track.kind === 'melody') return t('arrange.row.melody');
  if (track.kind === 'bass') return t('arrange.row.bass');
  if (track.kind === 'drums') return t('arrange.row.drums');
  return t('arrange.row.n', { n: index + 1 });
}

export interface TrackViewProps {
  track: TrackModel;
  index: number;
  bars: number;
  selected: boolean;
  clips: HTMLElement[];
  onSelect: () => void;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  silent: boolean; // muted, or another row is solo
  /** Row volume in dB; live = while dragging. */
  onVolume: (db: number, live: boolean) => void;
}

/** One horizontal row: name, mute button and its clips. Returns the header and the lane (both grid items). */
export function TrackView(p: TrackViewProps): HTMLElement[] {
  const header = h(
    'div',
    {
      class: `track__header${p.selected ? ' is-selected' : ''}${p.silent ? ' is-muted' : ''}`,
      style: `--clip-color: ${TRACK_COLORS[p.track.kind]}`,
      onClick: p.onSelect,
    },
    h('span', { class: 'track__swatch' }),
    h('span', { class: 'track__name' }, trackName(p.track, p.index)),
    IconButton({
      icon: 'solo',
      label: p.track.solo ? t('arrange.unsolo') : t('arrange.solo'),
      active: !!p.track.solo,
      onClick: (e) => {
        e.stopPropagation();
        p.onToggleSolo();
      },
    }),
    IconButton({
      icon: p.track.muted ? 'mute' : 'volume',
      label: p.track.muted ? t('arrange.unmute') : t('arrange.mute'),
      active: p.track.muted,
      onClick: (e) => {
        e.stopPropagation();
        p.onToggleMute();
      },
    }),
  );
  // Row volume right in the row header (no need to open the row settings)
  const db = p.track.volume ?? 0;
  const text = (v: number) => `${t('arrange.rowVolume')}: ${v > 0 ? '+' : ''}${v} dB`;
  const vol = h('input', { type: 'range', class: 'track__vol', min: -30, max: 6, step: 1, value: String(db), title: text(db), 'aria-label': t('arrange.rowVolume') }) as HTMLInputElement;
  const fill = () => vol.style.setProperty('--fill', `${((Number(vol.value) + 30) / 36) * 100}%`);
  fill();
  vol.addEventListener('click', (e) => e.stopPropagation());
  vol.addEventListener('pointerdown', (e) => e.stopPropagation());
  vol.addEventListener('input', () => {
    vol.title = text(Number(vol.value));
    fill();
    p.onVolume(Number(vol.value), true);
  });
  vol.addEventListener('change', () => p.onVolume(Number(vol.value), false));
  vol.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    vol.value = '0';
    fill();
    p.onVolume(0, false);
  });
  header.append(vol);
  const lane = h('div', { class: `track__lane${p.silent ? ' is-muted' : ''}`, 'data-track': p.track.id, style: `grid-template-columns: repeat(${p.bars}, var(--arrange-bar-width));` }, p.clips);
  return [header, lane];
}
