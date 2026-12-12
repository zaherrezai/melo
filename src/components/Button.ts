import { h } from './dom';
import { icon as iconSvg } from './icons';

export type ButtonVariant = 'normal' | 'primary' | 'subtle';

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  icon?: string;
  onClick?: (e: MouseEvent) => void;
  disabled?: boolean;
  active?: boolean;
  title?: string;
}

/** Text button, three variants: normal, primary, subtle. Height 32. */
export function Button(p: ButtonProps): HTMLButtonElement {
  return h(
    'button',
    {
      type: 'button',
      class: `btn btn--${p.variant ?? 'normal'}${p.active ? ' is-active' : ''}`,
      onClick: p.onClick,
      disabled: p.disabled,
      title: p.title,
      'aria-pressed': p.active === undefined ? undefined : String(p.active),
    },
    p.icon ? h('span', { class: 'btn__icon', html: iconSvg(p.icon) }) : null,
    h('span', { class: 'btn__label' }, p.label),
  );
}
