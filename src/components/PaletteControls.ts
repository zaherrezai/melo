import { h } from './dom';
import { XYPad } from './XYPad';
import { MoreToggle, VSlider } from './VSlider';
import { format } from './AdvancedPanel';
import { t, type TextKey } from '../i18n';
import type { Effects } from '../models';
import { FINE_PARAMS, PAD_IDS, centerPalette, describePalette, paletteChain, type FineId, type PadId, type SoundPalette } from '../audio/palette';
import { fromUnit, toUnit, type PluginParam } from '../audio/plugins/types';

const say = (key: string) => t(key as TextKey);

/**
 * The Sound Palette: three small pads (Shape, Colour, Movement) and a sentence that says what was made.
 * (Ready-made palettes were removed in round 7: the user found them not useful; audio/palette.ts still has them.) Works on any Effects object (Studio draft, a row, a clip).
 * onChange(live): live = while dragging (no undo step / no redraw needed).
 */
export function PaletteControls(effects: Effects, onChange: (live: boolean) => void, extra: HTMLElement[] = [], drums = false): HTMLElement {
  const parts = paletteParts(effects, onChange, { drums });
  return h('div', { class: 'palette' }, h('div', { class: 'palette__pads' }, parts.pads), parts.desc, h('div', { class: 'button-row' }, ...extra, parts.reset));
}

/**
 * The palette's pieces, so a panel can place them itself: the three pad cards, the sentence and "Back to the middle".
 * shapeMore: for drums, the Shape card's "More" holds these sliders (the drum's own length…) instead of attack/decay.
 */
export function paletteParts(
  effects: Effects,
  onChange: (live: boolean) => void,
  opts: { drums?: boolean; shapeMore?: HTMLElement[] } = {},
): { pads: HTMLElement[]; desc: HTMLElement; reset: HTMLElement } {
  const drums = !!opts.drums;
  const current = (): SoundPalette => effects.palette ?? centerPalette();
  const desc = h('p', { class: 'palette__desc' });
  const renderDesc = () => (desc.textContent = describePalette(effects.palette, say));

  const fineRefresh: (() => void)[] = [];
  const pads = PAD_IDS.map((id: PadId) => {
    const read = h('div', { class: 'pcard__read', dir: 'ltr' });
    const paintRead = () => {
      const v = current()[id];
      read.textContent = `${Math.round(v.x * 100)} · ${Math.round(v.y * 100)}`;
    };
    const update = (live: boolean) => (v: { x: number; y: number }) => {
      const next = structuredClone(current());
      next[id] = v;
      effects.palette = next;
      renderDesc();
      paintRead();
      fineRefresh.forEach((f) => f());
      onChange(live);
    };
    const pad = XYPad({
      title: t(`palette.${id}` as TextKey),
      axes: t(`palette.${id}.axes` as TextKey),
      corners: [0, 1, 2, 3].map((i) => t(`palette.${id}.c${i}` as TextKey)) as [string, string, string, string],
      value: current()[id],
      onInput: update(true),
      onChange: update(false),
    });
    paintRead();
    // "More": the exact settings behind this pad. Untouched = "auto" (follows the pad).
    const mini = h('div', { class: 'mini-sliders' });
    for (const f of FINE_PARAMS[id]) {
      const param = { id: f.id, name: f.id, min: f.min, max: f.max, default: f.min, unit: f.unit, curve: f.curve } as PluginParam;
      /** What the pad gives now (shape values depend on the sound itself, so they have none here). */
      const auto = (): number | null => {
        const c = paletteChain({ ...current(), fine: undefined }) as unknown as Record<string, number>;
        const key = f.id === 'brightDb' ? 'shelfDb' : f.id;
        return key in c ? c[key] : null;
      };
      const state = () => {
        const v = current().fine?.[f.id];
        if (v !== undefined) return { value: toUnit(param, v), text: format(v, f.unit) };
        const a = auto();
        return { value: a === null ? 0.5 : toUnit(param, a), text: t('fine.auto') };
      };
      const st = state();
      const slider = VSlider({
        label: t(`fine.${f.id}` as TextKey),
        title: t(`fine.${f.id}.hint` as TextKey),
        value: st.value,
        text: st.text,
        onInput: (u) => {
          const v = fromUnit(param, u);
          const next = structuredClone(current());
          (next.fine ??= {})[f.id as FineId] = v;
          effects.palette = next;
          renderDesc();
          onChange(true);
          return format(v, f.unit);
        },
        onChange: () => onChange(false),
        onReset: () => {
          const next = structuredClone(current());
          if (next.fine) delete next.fine[f.id];
          effects.palette = next;
          return state();
        },
      });
      fineRefresh.push(() => {
        const s2 = state();
        slider.set(s2.value, s2.text);
      });
      mini.append(slider.el);
    }
    const card = h('div', { class: 'pcard' });
    if (drums && id === 'shape') mini.replaceChildren(...(opts.shapeMore ?? []));
    const hasMore = mini.childElementCount > 0;
    card.append(pad.el, read, ...(hasMore ? [mini, MoreToggle(`pad.${id}${drums ? '.drum' : ''}`, mini, card, { more: t('more.more'), less: t('more.less') })] : []));
    return { el: card, set: (v: { x: number; y: number }) => (pad.set(v), paintRead()) };
  });

  function apply(p: SoundPalette) {
    effects.palette = structuredClone(p);
    pads.forEach((pad, i) => pad.set(effects.palette![PAD_IDS[i]]));
    fineRefresh.forEach((f) => f());
    renderDesc();
    onChange(false);
  }

  renderDesc();
  const reset = h('button', { type: 'button', class: 'chip chip--small chip--tool', onClick: () => apply(centerPalette()) }, t('palette.reset'));
  return { pads: pads.map((p) => p.el), desc, reset };
}
