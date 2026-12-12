import { h } from './dom';
import { icon as iconSvg } from './icons';

export interface IconButtonProps {
  icon: string;
  label: string; // shown as tooltip and read by screen readers
  onClick?: (e: MouseEvent) => void;
  active?: boolean;
  disabled?: boolean;
  primary?: boolean; // 40x40 main action (record / play); only one per bar
  tone?: 'accent' | 'record';
}

/** 32x32 icon button with a simple tooltip (30x30 inside a ToolbarGroup). */
export function IconButton(p: IconButtonProps): HTMLButtonElement {
  const cls = ['icon-btn'];
  if (p.primary) cls.push('icon-btn--primary');
  if (p.tone) cls.push(`icon-btn--${p.tone}`);
  if (p.active) cls.push('is-active');
  return h('button', {
    type: 'button',
    class: cls.join(' '),
    title: p.label,
    'aria-label': p.label,
    'aria-pressed': p.active === undefined ? undefined : String(p.active),
    disabled: p.disabled,
    onClick: p.onClick,
    html: iconSvg(p.icon),
  });
}
