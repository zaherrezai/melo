import { h } from '../components/dom';
import { Button } from '../components/Button';
import { toast } from '../components/Toast';
import { t } from '../i18n';
import { store, newProject, isProject } from './store';
import type { Project } from '../models';

/**
 * Safe start: if Melo closed while starting or while playing (the page crashed or froze),
 * the next start offers to open with an empty song. The song is never lost: it is kept as a backup
 * that Settings can bring back.
 */
const GUARD = 'melo.guard'; // 'boot' while starting, 'play' while playing
const BACKUP = 'melo.project.backup';

let crashedLastTime: string | null = null;

export function beginStart(): void {
  try {
    crashedLastTime = localStorage.getItem(GUARD);
    localStorage.setItem(GUARD, 'boot');
    window.addEventListener('pagehide', () => localStorage.removeItem(GUARD)); // a normal close is not a crash
  } catch {
    /* storage blocked: no safe start */
  }
}

/** The app has drawn itself and nothing froze. */
export function startDone(): void {
  setTimeout(() => {
    try {
      if (localStorage.getItem(GUARD) === 'boot') localStorage.removeItem(GUARD);
    } catch {
      /* ignore */
    }
  }, 4000);
}

export function markPlaying(playing: boolean): void {
  try {
    if (playing) localStorage.setItem(GUARD, 'play');
    else if (localStorage.getItem(GUARD) === 'play') localStorage.removeItem(GUARD);
  } catch {
    /* ignore */
  }
}

export function hasBackup(): boolean {
  try {
    return !!localStorage.getItem(BACKUP);
  } catch {
    return false;
  }
}

/** Puts the song kept by "Start with an empty song" back (the current one becomes the backup). */
export function restoreBackup(): boolean {
  try {
    const raw = localStorage.getItem(BACKUP);
    const p = raw ? (JSON.parse(raw) as Project) : null;
    if (!p || !isProject(p)) return false;
    localStorage.setItem(BACKUP, JSON.stringify(store.project));
    store.replaceProject(p);
    return true;
  } catch {
    return false;
  }
}

/** Shows the safe-start notice when the last visit ended in a crash or freeze. */
export function SafeStartNotice(): HTMLElement | null {
  if (!crashedLastTime) return null;
  const el: HTMLElement = h(
    'div',
    { class: 'notice safe-start', role: 'alert' },
    h(
      'div',
      { class: 'notice__text' },
      h('strong', {}, t('safe.title')),
      h('p', {}, t(crashedLastTime === 'play' ? 'safe.textPlay' : 'safe.textBoot')),
      h(
        'div',
        { class: 'button-row' },
        Button({
          label: t('safe.empty'),
          icon: 'file',
          variant: 'primary',
          onClick: () => {
            try {
              localStorage.setItem(BACKUP, JSON.stringify(store.project));
            } catch {
              /* too big for storage: keep going, the song stays in the export */
            }
            store.replaceProject(newProject());
            el.remove();
            toast(t('safe.kept'));
          },
        }),
        Button({ label: t('safe.keep'), variant: 'subtle', onClick: () => el.remove() }),
      ),
    ),
  );
  crashedLastTime = null;
  return el;
}
