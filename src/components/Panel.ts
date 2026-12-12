import { h } from './dom';

/** Frame with a title and 16px padding. */
export function Panel(title: string, body: (Node | null)[], opts: { class?: string; actions?: HTMLElement[] } = {}): HTMLElement {
  return h(
    'section',
    { class: `panel${opts.class ? ` ${opts.class}` : ''}` },
    h('header', { class: 'panel__header' }, h('h2', { class: 'panel__title' }, title), opts.actions?.length ? h('div', { class: 'panel__actions' }, opts.actions) : null),
    h('div', { class: 'panel__body' }, body),
  );
}
