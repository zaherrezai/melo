import * as Tone from 'tone';
import type { MeloPlugin } from './types';

/**
 * Example of our own plugin. Copy this file, change it, and register it in main.ts with
 * registerPlugin(MY_PLUGIN). It then shows up in every "Add effect" list.
 */
export const EXAMPLE_WIDEN: MeloPlugin = {
  id: 'custom.widen',
  kind: 'effect',
  source: 'custom',
  name: 'widen',
  techName: 'Stereo widener',
  icon: 'layers',
  simple: { param: 'width', low: 'plugin.simple.narrow', high: 'plugin.simple.wide' },
  params: [{ id: 'width', name: 'Stereo width', min: 0, max: 1, default: 0.7, unit: '%' }],
  create() {
    const widener = new Tone.StereoWidener(0.7);
    return {
      input: widener,
      output: widener,
      setParam: (id, v) => id === 'width' && widener.width.rampTo(v, 0.05),
      dispose: () => widener.dispose(),
    };
  },
};
