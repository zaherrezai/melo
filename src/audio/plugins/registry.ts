import type { MeloPlugin, PluginKind } from './types';

/** Every plugin the app knows: built-in, custom and loaded WAMs register here. */
const plugins = new Map<string, MeloPlugin>();

export function registerPlugin(plugin: MeloPlugin): void {
  if (plugins.has(plugin.id)) console.warn(`Plugin ${plugin.id} registered twice; the last one wins.`);
  plugins.set(plugin.id, plugin);
}

export function getPlugin(id: string): MeloPlugin | undefined {
  return plugins.get(id);
}

export function listPlugins(kind?: PluginKind): MeloPlugin[] {
  return [...plugins.values()].filter((p) => !kind || p.kind === kind);
}
