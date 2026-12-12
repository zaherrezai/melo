import { h } from './dom';
import { Button } from './Button';
import { XYPad } from './XYPad';
import { toast } from './Toast';
import { t, type TextKey } from '../i18n';
import type { Effects } from '../models';
import {
  PAD_IDS,
  PALETTE_PRESETS,
  centerPalette,
  deleteUserPalette,
  describePalette,
  samePalette,
  saveUserPalette,
  userPalettes,
  type PadId,
  type PalettePreset,
  type SoundPalette,
} from '../audio/palette';

const say = (key: string) => t(key as TextKey);

/**
 * The Sound Palette: three pads (Shape, Colour, Movement), a sentence that says what was made,
 * ready-made palettes and "Save as preset". Works on any Effects object (Studio draft, a row, a clip).
 * onChange(live): live = while dragging (no undo step / no redraw needed).
 */
export function PaletteControls(effects: Effects, onChange: (live: boolean) => void, extra: HTMLElement[] = []): HTMLElement {
  const current = (): SoundPalette => effects.palette ?? centerPalette();
  const desc = h('p', { class: 'palette__desc' });
  const presetsHost = h('div', { class: 'chips' });
  const renderDesc = () => (desc.textContent = describePalette(effects.palette, say));

  const pads = PAD_IDS.map((id: PadId) => {
    const update = (live: boolean) => (v: { x: number; y: number }) => {
      const next = structuredClone(current());
      next[id] = v;
      effects.palette = next;
      renderDesc();
      if (!live) renderPresets();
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
    renderPresets();
    onChange(false);
  }

  function renderPresets() {
    const chip = (preset: PalettePreset, label: string, removable: boolean) => {
      const active = samePalette(effects.palette, preset.palette);
      const btn = h('button', { type: 'button', class: `chip${active ? ' is-active' : ''}`, 'aria-pressed': String(active), onClick: () => apply(preset.palette) }, label);
      if (!removable) return btn;
      return h(
        'span',
        { class: 'chip-group' },
        btn,
        h(
          'button',
          {
            type: 'button',
            class: 'chip chip--icon',
            'aria-label': t('palette.deletePreset', { name: label }),
            title: t('palette.deletePreset', { name: label }),
            onClick: () => {
              deleteUserPalette(preset.id);
              renderPresets();
            },
          },
          '×',
        ),
      );
    };
    presetsHost.replaceChildren(
      ...PALETTE_PRESETS.map((p) => chip(p, t(`palette.preset.${p.id}` as TextKey), false)),
      ...userPalettes().map((p) => chip(p, p.name ?? '', true)),
    );
  }

  renderDesc();
  renderPresets();
  return h(
    'div',
    { class: 'palette' },
    h('div', { class: 'palette__pads' }, pads.map((p) => p.el)),
    desc,
    h('p', { class: 'sound__label' }, t('palette.presets')),
    presetsHost,
    h(
      'div',
      { class: 'button-row' },
      ...extra,
      Button({
        label: t('palette.save'),
        icon: 'save',
        variant: 'subtle',
        onClick: () => {
          const name = t('palette.myPreset', { n: userPalettes().length + 1 });
          saveUserPalette(name, current());
          renderPresets();
          toast(t('palette.saved', { name }));
        },
      }),
      Button({ label: t('palette.reset'), icon: 'undo', variant: 'subtle', onClick: () => apply(centerPalette()) }),
    ),
  );
}
