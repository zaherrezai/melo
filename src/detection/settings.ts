/** Note-finder settings. Kept apart from basicPitch.ts so the UI can use them without loading the model code. */

export const MIN_AMPLITUDE = 0.12; // humming
export const SONG_MIN_AMPLITUDE = 0.2;

/**
 * What the recording is:
 *  hum        one voice (humming, singing, whistling) -> one melody
 *  song       a full song or several instruments -> all notes (chords too)
 *  songMelody a full song -> only its top line (the highest note at each moment)
 */
export type DetectMode = 'hum' | 'song' | 'songMelody';

/** Everything the user can tune, then "Find again" (the model output is kept, so this is quick). */
export interface DetectSettings {
  mode: DetectMode;
  /** hum only: 'tracker' = quick single-voice tracker (falls back to the model when it finds too little), 'model' = Basic Pitch. */
  engine: 'tracker' | 'model';
  onset: number; // Basic Pitch onset threshold 0..1: how sure it must be that a note starts
  frame: number; // Basic Pitch frame threshold 0..1: how sure it must be that a note still sounds
  minNoteMs: number; // shortest note kept
  minLoudness: number; // quietest note kept (Basic Pitch amplitude 0..1)
  fromSeconds: number; // where in the file to start (songs use MAX_SONG_SECONDS from here)
  /** hum: move notes sung slightly out of tune to the tune's key. */
  inKey?: boolean;
  /** hum: find the speed the tune was sung at (else the song's speed, counted from the first note). */
  findSpeed?: boolean;
  /** hum, quick engine: 'pyin' (smooth, sure pitch line; default), plain 'yin' (the older tracker) or 'crepe' (small neural network, ~2.6 MB download, slower). */
  tracker?: 'pyin' | 'yin' | 'crepe';
}

export function defaultDetectSettings(mode: DetectMode): DetectSettings {
  return mode === 'hum'
    ? { mode, engine: 'tracker', onset: 0.35, frame: 0.2, minNoteMs: 90, minLoudness: MIN_AMPLITUDE, fromSeconds: 0, inKey: true, findSpeed: true }
    : { mode, engine: 'model', onset: 0.5, frame: 0.3, minNoteMs: 58, minLoudness: SONG_MIN_AMPLITUDE, fromSeconds: 0 };
}

