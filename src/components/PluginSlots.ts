import { h } from './dom';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { MacroSlider } from './MacroSlider';
import { AdvancedPanel } from './AdvancedPanel';
import { openMenu } from './Toolbar';
import { t, type TextKey } from '../i18n';
import { uid } from '../models';
import { getPlugin, listPlugins } from '../audio/plugins/registry';
import { CORE_CHAIN } from '../audio/plugins/builtin';
import { fromUnit, paramValue, toUnit, type PluginSlot } from '../audio/plugins/types';

/**
 * A list of plugin slots ("Extra effects") for the Studio, a row or the whole song.
 * onChange(true) = slots were added/removed/turned off (rebuild), onChange(false) = only values moved.
 */
export function PluginSlots(slots: PluginSlot[], onChange: (structural: boolean) => void, title: TextKey = 'plugins.title'): HTMLElement {
  const list = h('div', { class: 'stack' });
  const core = new Set(CORE_CHAIN.map((p) => p.id));

  slots.forEach((slot, index) => {
    const plugin = getPlugin(slot.pluginId);
    if (!plugin) {
      list.append(h('div', { class: 'slot slot--missing' }, h('span', { class: 'slot__name' }, t('plugins.missing', { id: slot.pluginId })), IconButton({ icon: 'trash', label: t('plugins.remove'), onClick: () => remove(index) })));
      return;
    }
    const head = h(
      'div',
      { class: 'slot__head' },
      h('span', { class: 'slot__name' }, t(`plugin.${plugin.name}` as TextKey)),
      IconButton({
        icon: slot.bypass ? 'mute' : 'volume',
        label: slot.bypass ? t('plugins.turnOn') : t('plugins.turnOff'),
        active: !!slot.bypass,
        onClick: () => {
          slot.bypass = !slot.bypass;
          onChange(true);
        },
      }),
      IconButton({ icon: 'trash', label: t('plugins.remove'), onClick: () => remove(index) }),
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
    if (plugin.simple) {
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
    list.append(h('div', { class: `slot${slot.bypass ? ' is-off' : ''}` }, head, simple, adv.el));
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
          .filter((p) => !core.has(p.id))
          .map((p) => ({
            id: p.id,
            icon: p.icon ?? 'sliders',
            label: t(`plugin.${p.name}` as TextKey),
            onClick: () => {
              slots.push({ id: uid('s'), pluginId: p.id, params: {} });
              onChange(true);
            },
          })),
      ),
  });

  return h('div', { class: 'plugins' }, h('h3', { class: 'label' }, t(title)), list, h('div', { class: 'button-row' }, addBtn));
}
