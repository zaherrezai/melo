import * as Tone from 'tone';
import { getPlugin } from './registry';
import type { PluginInstance, PluginSlot } from './types';
import { paramValue } from './types';

/**
 * A row of plugin slots in series: input -> slot 1 -> slot 2 -> … -> output.
 * Bypassed or unknown plugins are skipped. Changing only values updates them live;
 * adding, removing or reordering slots rebuilds the chain.
 */
export class PluginChain {
  readonly input = new Tone.Gain(1);
  readonly output = new Tone.Gain(1);
  private running: { slot: PluginSlot; inst: PluginInstance }[] = [];
  private shape: string | null = null; // null = not wired yet (an empty chain must still connect input -> output)

  constructor(slots: PluginSlot[] = []) {
    this.update(slots);
  }

  update(slots: PluginSlot[]): void {
    const active = slots.filter((s) => !s.bypass && getPlugin(s.pluginId));
    const shape = active.map((s) => `${s.id}:${s.pluginId}`).join(',');
    if (shape === this.shape) {
      // Same plugins: only push the current values.
      active.forEach((slot, i) => {
        const plugin = getPlugin(slot.pluginId)!;
        this.running[i].slot = slot;
        for (const p of plugin.params) this.running[i].inst.setParam(p.id, paramValue(plugin, slot, p.id));
      });
      return;
    }
    this.shape = shape;
    this.input.disconnect();
    const old = this.running;
    this.running = active.map((slot) => {
      const plugin = getPlugin(slot.pluginId)!;
      const inst = plugin.create();
      for (const p of plugin.params) inst.setParam(p.id, paramValue(plugin, slot, p.id));
      return { slot, inst };
    });
    let prev: Tone.ToneAudioNode = this.input;
    for (const { inst } of this.running) {
      prev.connect(inst.input);
      prev = inst.output;
    }
    prev.connect(this.output);
    // Let the old plugins' tails ring out before freeing them.
    setTimeout(() => old.forEach(({ inst }) => inst.dispose()), 3000);
  }

  ready(): Promise<void> {
    return Promise.all(this.running.map(({ inst }) => inst.ready?.())).then(() => undefined);
  }

  dispose(): void {
    this.running.forEach(({ inst }) => inst.dispose());
    this.input.dispose();
    this.output.dispose();
  }
}
