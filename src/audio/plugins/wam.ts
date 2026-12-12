import type { MeloPlugin } from './types';
import { registerPlugin } from './registry';

/**
 * Web Audio Modules (WAM 2.0) host adapter — STUB.
 *
 * Goal: load a third-party WAM plugin from a URL and register it as a normal MeloPlugin,
 * so it can go into any slot without other code changing.
 *
 * TODO (to make it real):
 *  1. `npm i @webaudiomodules/sdk` and once per AudioContext call
 *     `const [hostGroupId] = await initializeWamHost(Tone.getContext().rawContext)`.
 *  2. `const { default: WAM } = await import(/* @vite-ignore *\/ url)` (the plugin's index.js).
 *  3. `const wam = await WAM.createInstance(hostGroupId, rawContext)`; `wam.audioNode` is a
 *     Web Audio node: wrap it with `Tone.connect` between a Tone.Gain input and output.
 *  4. Read `await wam.audioNode.getParameterInfo()` to build `params` (id, min, max, default)
 *     and call `wam.audioNode.setParameterValues({ [id]: { id, value, normalized: false } })` in setParam.
 *  5. Because create() must be synchronous, return the Gain pair at once and connect the WAM
 *     node when it has loaded (ready() resolves then). Offline rendering (WAV export) needs
 *     its own instance in the offline context, so steps 1–3 must also run there.
 *  6. Only load plugins from addresses the user chose; a WAM runs code in the page.
 * Note: the artifact viewer blocks loading code from other sites, so WAMs only work in the
 * self-hosted app (npm run dev / your own server).
 */

export interface WamManifest {
  url: string; // the plugin's index.js
  name?: string;
}

export async function loadWamPlugin(manifest: WamManifest): Promise<MeloPlugin> {
  // Validates the shape only; real loading is not implemented yet (see TODO above).
  if (!/^https:\/\//.test(manifest.url)) throw new Error('A WAM plugin must be loaded from an https address.');
  throw new Error('Web Audio Modules are not supported yet.');
}

/** Registers a WAM so it appears in the plugin list. */
export async function addWamPlugin(manifest: WamManifest): Promise<MeloPlugin> {
  const plugin = await loadWamPlugin(manifest);
  registerPlugin(plugin);
  return plugin;
}
