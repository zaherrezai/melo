import { h } from './dom';
import { IconButton } from './IconButton';
import { icon as iconSvg } from './icons';
import { t } from '../i18n';

export interface ToolbarItem {
  id: string;
  label: string;
  icon?: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  showLabel?: boolean; // text button instead of icon-only
  primary?: boolean; // 40x40 main action
  tone?: 'accent' | 'record';
}

export interface ToolbarGroupDef {
  id: string;
  items?: ToolbarItem[];
  content?: HTMLElement[]; // custom content such as a number display
  low?: boolean; // less important: moves into the "…" menu on small screens
  end?: boolean; // pushed to the end of the bar
  bare?: boolean; // no frame (used for the single primary button)
}

/** A group of related buttons. Height 40, 1px frame, radius 8, never shrinks. */
export function ToolbarGroup(g: ToolbarGroupDef): HTMLElement {
  const cls = ['tb-group'];
  if (g.low) cls.push('tb-group--low');
  if (g.end) cls.push('tb-group--end');
  if (g.bare) cls.push('tb-group--bare');
  const el = h('div', { class: cls.join(' '), role: 'group', 'data-group': g.id });
  for (const item of g.items ?? []) el.append(renderItem(item));
  for (const c of g.content ?? []) el.append(c);
  return el;
}

function renderItem(item: ToolbarItem): HTMLElement {
  if (item.showLabel) {
    return h(
      'button',
      {
        type: 'button',
        class: `tb-text-btn${item.active ? ' is-active' : ''}${item.tone ? ` tb-text-btn--${item.tone}` : ''}`,
        onClick: item.onClick,
        disabled: item.disabled,
        title: item.label,
        'aria-pressed': item.active === undefined ? undefined : String(item.active),
        'data-item': item.id,
      },
      item.icon ? h('span', { class: 'btn__icon', html: iconSvg(item.icon) }) : null,
      h('span', { class: 'btn__label' }, item.label),
    );
  }
  const b = IconButton({ icon: item.icon ?? 'note', label: item.label, onClick: item.onClick, active: item.active, disabled: item.disabled, primary: item.primary, tone: item.tone });
  b.dataset.item = item.id;
  return b;
}

/** A bar of ToolbarGroups. Height 44 (toolbar) or 48 (transport). Fixed height, flex-shrink: 0. */
export function Toolbar(groups: ToolbarGroupDef[], kind: 'toolbar' | 'transport' = 'toolbar'): HTMLElement {
  const bar = h('div', { class: `toolbar toolbar--${kind}`, role: 'toolbar' });
  const lowGroups = groups.filter((g) => g.low && g.items?.length);
  for (const g of groups) {
    if (g.end && lowGroups.length) bar.append(moreButton(lowGroups));
    bar.append(ToolbarGroup(g));
  }
  if (lowGroups.length && !groups.some((g) => g.end)) bar.append(moreButton(lowGroups));
  return bar;
}

function moreButton(lowGroups: ToolbarGroupDef[]): HTMLElement {
  const wrap = h('div', { class: 'tb-group tb-more' });
  const btn = IconButton({
    icon: 'more',
    label: t('common.more'),
    onClick: (e) => {
      e.stopPropagation();
      openMenu(btn, lowGroups.flatMap((g) => g.items ?? []));
    },
  });
  wrap.append(btn);
  return wrap;
}

let openMenuEl: HTMLElement | null = null;

export function closeMenu(): void {
  openMenuEl?.remove();
  openMenuEl = null;
}

/** Floating menu anchored to a button. */
export function openMenu(anchor: HTMLElement, items: ToolbarItem[]): void {
  closeMenu();
  const menu = h('div', { class: 'menu', role: 'menu' });
  for (const item of items) {
    menu.append(
      h(
        'button',
        {
          type: 'button',
          class: `menu__item${item.active ? ' is-active' : ''}`,
          role: 'menuitem',
          disabled: item.disabled,
          onClick: () => {
            closeMenu();
            item.onClick();
          },
        },
        item.icon ? h('span', { class: 'btn__icon', html: iconSvg(item.icon) }) : null,
        h('span', { class: 'btn__label' }, item.label),
      ),
    );
  }
  document.body.append(menu);
  // Keep the whole menu on screen and next to its button; scrolling the page moves it along.
  const place = () => {
    Object.assign(menu.style, { left: '', right: '', maxHeight: '', overflowY: '' });
    const r = anchor.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    if (rtl) menu.style.left = `${Math.max(4, r.left)}px`;
    else menu.style.right = `${Math.max(4, window.innerWidth - r.right)}px`;
    // Below the button if it fits, else above it, else as tall as the screen allows (scrolls).
    const vh = window.innerHeight;
    const below = vh - r.bottom - 8;
    const above = r.top - 8;
    const h0 = menu.scrollHeight;
    if (h0 <= below) menu.style.top = `${r.bottom + 4}px`;
    else if (h0 <= above) menu.style.top = `${r.top - 4 - h0}px`;
    else {
      menu.style.top = '4px';
      menu.style.maxHeight = `${vh - 8}px`;
      menu.style.overflowY = 'auto';
    }
    const box = menu.getBoundingClientRect();
    if (box.left < 4) {
      menu.style.right = '';
      menu.style.left = '4px';
    } else if (box.right > window.innerWidth - 4) {
      menu.style.left = '';
      menu.style.right = '4px';
    }
  };
  place();
  const onScroll = (e: Event) => {
    if (menu.contains(e.target as Node)) return; // scrolling the menu itself
    if (openMenuEl !== menu) return window.removeEventListener('scroll', onScroll, true);
    if (anchor.isConnected) return place();
    window.removeEventListener('scroll', onScroll, true);
    closeMenu();
  };
  window.addEventListener('scroll', onScroll, true);
  openMenuEl = menu;
  setTimeout(() => document.addEventListener('pointerdown', onOutside, { once: true }));
  function onOutside(e: Event) {
    if (openMenuEl !== menu) return; // this menu is already gone: never close a newer one
    if (!menu.contains(e.target as Node)) closeMenu();
    else document.addEventListener('pointerdown', onOutside, { once: true });
  }
}
