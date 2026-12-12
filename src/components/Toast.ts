import { h, token } from './dom';

let host: HTMLElement | null = null;

/** Short message such as "Clip saved". */
export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  if (!host) {
    host = h('div', { class: 'toast-host', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const el = h('div', { class: `toast toast--${kind}` }, message);
  host.append(el);
  requestAnimationFrame(() => el.classList.add('is-visible'));
  setTimeout(() => {
    el.classList.remove('is-visible');
    setTimeout(() => el.remove(), token('--transition-fast') * 3);
  }, token('--toast-duration'));
}
