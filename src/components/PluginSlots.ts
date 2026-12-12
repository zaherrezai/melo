import { h } from './dom';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { MacroSlider } from './MacroSlider';
import { XYPad } from './XYPad';
import { AdvancedPanel } from './AdvancedPanel';
import { openMenu } from './Toolbar';
import { t, type TextKey } from '../i18n';
import { uid } from '../models';
import { getPlugin, listPlugins } from '../audio/plugins/registry';
import { SLOT_START } from '../audio/plugins/builtin';
import { fromUnit, paramValue, toUnit, type PluginSlot } from '../audio/plugins/types';

/** Drag-and-drop types: a new effect from the effects strip, or a slot being moved in its list. */
export const DRAG_PLUGIN = 'application/x-melo-plugin';
const DRAG_SLOT = 'application/x-melo-slot';

/** Adds an effect (by plugin id) to a list of slots. */
export function addPluginSlot(slots: PluginSlot[], pluginId: string, at = slots.length): void {
  slots.splice(at, 0, newSlot(pluginId));
}

/** A new slot of an effect; the four simple effects start audible (see SLOT_START). */
export function newSlot(pluginId: string): PluginSlot {
  return { id: uid('s'), pluginId, params: { ...(SLOT_START[pluginId] ?? {}) } };
}

/**
 * A list of plugin slots ("Extra effects") for the Studio, a row or the whole song.
 * onChange(true) = slots were added/removed/turned off (rebuild), onChange(false) = only values moved.
 */
export function PluginSlots(slots: PluginSlot[], onChange: (structural: boolean) => void, title: TextKey = 'plugins.title', opts: { single?: boolean } = {}): HTMLElement {
  const list = h('div', { class: 'slots' });

  const list_id = uid('l'); // a slot can only be moved inside its own list
  slots.forEach((slot, index) => {
    const plugin = getPlugin(slot.pluginId);
    if (!plugin) {
      list.append(h('div', { class: 'slot slot--missing' }, h('span', { class: 'slot__name' }, t('plugins.missing', { id: slot.pluginId })), IconButton({ icon: 'trash', label: t('plugins.remove'), onClick: () => remove(index) })));
      return;
    }
    const head = h(
      'div',
      { class: 'slot__head' },
      opts.single ? null : h('span', { class: 'slot__grip', 'aria-hidden': 'true', title: t('plugins.dragToMove') }, '⋮⋮'),
      h('span', { class: 'slot__name' }, t(`plugin.${plugin.name}` as TextKey)),
      opts.single ? null : IconButton({
        icon: slot.bypass ? 'mute' : 'volume',
        label: slot.bypass ? t('plugins.turnOn') : t('plugins.turnOff'),
        active: !!slot.bypass,
        onClick: () => {
          slot.bypass = !slot.bypass;
          onChange(true);
        },
      }),
      opts.single ? null : IconButton({ icon: 'trash', label: t('plugins.remove'), onClick: () => remove(index) }),
    );
    const adv = AdvancedPanel(
      [
        {
          plugin,
          get: (id) => paramValue(plugin, slot, id),
          set: (id, v) => {
            slot.params[id] = v;
            onChange(false);
          },
        },
      ],
      () => {
        slot.params = {};
        onChange(false);
      },
    );
    let simple: HTMLElement | null = null;
    if (plugin.xy) {
      // The effect as a square: drag the dot to move two settings at once.
      const px = plugin.params.find((x) => x.id === plugin.xy!.x)!;
      const py = plugin.params.find((x) => x.id === plugin.xy!.y)!;
      const at = () => ({ x: toUnit(px, paramValue(plugin, slot, px.id)), y: toUnit(py, paramValue(plugin, slot, py.id)) });
      const move = (v: { x: number; y: number }) => {
        slot.params[px.id] = fromUnit(px, v.x);
        slot.params[py.id] = fromUnit(py, v.y);
        adv.refresh();
        onChange(false);
      };
      const pad = XYPad({
        title: '',
        axes: t(`xy.${plugin.name}` as TextKey),
        corners: ['', '', '', ''],
        value: at(),
        onInput: move,
        onChange: move,
      });
      simple = pad.el;
      simple.classList.add('slot__pad');
    } else if (plugin.simple) {
      const p = plugin.params.find((x) => x.id === plugin.simple!.param)!;
      simple = MacroSlider({
        label: t('plugins.amount'),
        low: t(plugin.simple.low as TextKey),
        high: t(plugin.simple.high as TextKey),
        value: toUnit(p, paramValue(plugin, slot, p.id)),
        onInput: (u) => {
          slot.params[p.id] = fromUnit(p, u);
          adv.refresh();
          onChange(false);
        },
      });
    }
    const card = h('div', { class: `slot${slot.bypass ? ' is-off' : ''}`, draggable: opts.single ? 'false' : 'true' }, head, simple, adv.el);
    // Drag a card (by its head) onto another card to change the order.
    card.addEventListener('dragstart', (e) => {
      if (!(e.target as HTMLElement).closest('.slot__head')) return void e.preventDefault();
      e.dataTransfer?.setData(DRAG_SLOT, `${list_id}:${index}`);
      card.classList.add('is-dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
    card.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes(DRAG_SLOT) || e.dataTransfer?.types.includes(DRAG_PLUGIN)) {
        e.preventDefault();
        card.classList.add('is-drop');
      }
    });
    card.addEventListener('dragleave', () => card.classList.remove('is-drop'));
    card.addEventListener('drop', (e) => {
      card.classList.remove('is-drop');
      const moved = e.dataTransfer?.getData(DRAG_SLOT);
      const added = e.dataTransfer?.getData(DRAG_PLUGIN);
      if (moved) {
        const [from, i] = moved.split(':');
        if (from !== list_id) return;
        e.preventDefault();
        e.stopPropagation();
        const [item] = slots.splice(Number(i), 1);
        slots.splice(index, 0, item);
        onChange(true);
      } else if (added && getPlugin(added)) {
        e.preventDefault();
        e.stopPropagation();
        addPluginSlot(slots, added, index);
        onChange(true);
      }
    });
    list.append(card);
  });

  function remove(index: number) {
    slots.splice(index, 1);
    onChange(true);
  }

  const addBtn = Button({
    label: t('plugins.add'),
    icon: 'plus',
    variant: 'subtle',
    onClick: () =>
      openMenu(
        addBtn,
        listPlugins('effect')
        .filter((p) => !(p.id in SLOT_START)) // the four simple effects are the sliders; Room, Echo, Filter, Drive are their box versions
          .map((p) => ({
            id: p.id,
            icon: p.icon ?? 'sliders',
            label: t(`plugin.${p.name}` as TextKey),
            onClick: () => {
              addPluginSlot(slots, p.id);
              onChange(true);
            },
          })),
      ),
  });

  const box = h('div', { class: 'plugins' }, h('h3', { class: 'label' }, t(title)), list, opts.single ? null : h('div', { class: 'button-row' }, addBtn));
  if (opts.single) return box;
  // An effect dragged from the effects strip can be dropped anywhere on the list.
  box.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes(DRAG_PLUGIN)) e.preventDefault();
  });
  box.addEventListener('drop', (e) => {
    const added = e.dataTransfer?.getData(DRAG_PLUGIN);
    if (!added || !getPlugin(added)) return;
    e.preventDefault();
    addPluginSlot(slots, added);
    onChange(true);
  });
  return box;
}
