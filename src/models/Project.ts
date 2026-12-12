import type { Pattern } from './Pattern';
import type { Track } from './Track';
import type { Clip } from './Clip';
import type { PluginSlot } from '../audio/plugins/types';

export const PROJECT_VERSION = 1;

export interface Project {
  version: number;
  tempo: number; // overall speed
  loop: boolean;
  patterns: Pattern[];
  tracks: Track[];
  clips: Clip[];
  draft: Pattern; // the pattern being edited in Studio
  draftSourceId: string | null; // set when the draft edits an existing pattern
  masterPlugins?: PluginSlot[]; // effects on the whole song, last in the chain
  songBars?: number; // length of the Arrange canvas (it also grows to fit the clips)
  songLoop?: { start: number; end: number } | null; // part of the song to repeat, in beats (null = whole song)
}
