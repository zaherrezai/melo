import { h } from './dom';
import { Button } from './Button';
import { XYPad } from './XYPad';
import { t, type TextKey } from '../i18n';
import type { Effects } from '../models';
import { PAD_IDS, centerPalette, describePalette, type PadId, type SoundPalette } from '../audio/palette';

const say = (key: string) => t(key as TextKey);

/**
 * The Sound Palette: three small pads (Shape, Colour, Movement) and a sentence that says what was made.
 * (Ready-made palettes were removed in round 7: the user found them not useful; audio/palette.ts still has them.) Works on any Effects object (Studio draft, a row, a clip).
 * onChange(live): live = while dragging (no undo step / no redraw needed).
 */
export function PaletteControls(effects: Effects, onChange: (live: boolean) => void, extra: HTMLElement[] = []): HTMLElement {
  const current = (): SoundPalette => effects.palette ?? centerPalette();
  const desc = h('p', { class: 'palette__desc' });
  const renderDesc = () => (desc.textContent = describePalette(effects.palette, say));

  const pads = PAD_IDS.map((id: PadId) => {
    const update = (live: boolean) => (v: { x: number; y: number }) => {
      const next = structuredClone(current());
      next[id] = v;
      effects.palette = next;
      renderDesc();
      onChange(live);
    };
    return XYPad({
      title: t(`palette.${id}` as TextKey),
      axes: t(`palette.${id}.axes` as TextKey),
      corners: [0, 1, 2, 3].map((i) => t(`palette.${id}.c${i}` as TextKey)) as [string, string, string, string],
      value: current()[id],
      onInput: update(true),
      onChange: update(false),
    });
  });

  function apply(p: SoundPalette) {
    effects.palette = structuredClone(p);
    pads.forEach((pad, i) => pad.set(effects.palette![PAD_IDS[i]]));
    renderDesc();
    onChange(false);
  }

  renderDesc();
  return h(
    'div',
    { class: 'palette' },
    h('div', { class: 'palette__pads' }, pads.map((p) => p.el)),
    desc,
    h(
      'div',
      { class: 'button-row' },
      ...extra,
      Button({ label: t('palette.reset'), icon: 'undo', variant: 'subtle', onClick: () => apply(centerPalette()) }),
    ),
  );
}
