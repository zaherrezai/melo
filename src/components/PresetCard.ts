import { h } from './dom';
import { icon as iconSvg } from './icons';

export interface PresetCardProps {
  name: string;
  icon: string;
  selected: boolean;
  onSelect: () => void;
  onPreview: () => void; // plays a short sample on hover
}

/** Small card with a name and icon; hovering plays a short sample. */
export function PresetCard(p: PresetCardProps): HTMLElement {
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;
  return h(
    'button',
    {
      type: 'button',
      class: `preset-card${p.selected ? ' is-selected' : ''}`,
      'aria-pressed': String(p.selected),
      onClick: () => {
        p.onSelect();
        p.onPreview();
      },
      onPointerenter: (e: PointerEvent) => {
        if (e.pointerType !== 'mouse') return;
        hoverTimer = setTimeout(p.onPreview, 180);
      },
      onPointerleave: () => hoverTimer && clearTimeout(hoverTimer),
    },
    h('span', { class: 'preset-card__icon', html: iconSvg(p.icon) }),
    h('span', { class: 'preset-card__name' }, p.name),
  );
}
