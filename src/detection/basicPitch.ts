import * as tf from '@tensorflow/tfjs';
import { BasicPitch, addPitchBendsToNoteEvents, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import type { Note } from '../models';
import { BEATS_PER_BAR, MAX_BARS, uid } from '../models';
import { trackPitch } from './pitchTrack';
import { MAX_SONG_SECONDS } from './limits';

/**
 * Hum -> notes. First a single-voice pitch tracker made for humming (pitchTrack.ts);
 * if it finds nothing, Spotify's Basic Pitch model runs in the browser as a fallback.
 * The result is cleaned into one melody snapped to a sixteenth-note grid.
 */

const MODEL_RATE = 22050;
const GRID = 0.25; // beats (sixteenth note)
const MIN_AMPLITUDE = 0.12;
const TRACK_RATE = 16000;
const VOICE_MIN_HZ = 70;
const VOICE_MAX_HZ = 1100;

let model: BasicPitch | null = null;

/**
 * The model weights ship as base64 text (weights.b64.txt) instead of a .bin file,
 * so the app can be hosted where only common file types are served.
 */
async function loadGraphModel(): Promise<tf.GraphModel> {
  const base = `${import.meta.env.BASE_URL}model/`;
  const [json, b64] = await Promise.all([
    fetch(`${base}model.json`).then((r) => r.json()),
    fetch(`${base}weights.b64.txt`).then((r) => r.text()),
  ]);
  const bin = atob(b64.trim());
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return tf.loadGraphModel(
    tf.io.fromMemory({
      modelTopology: json.modelTopology,
      weightSpecs: json.weightsManifest.flatMap((m: { weights: tf.io.WeightsManifestEntry[] }) => m.weights),
      weightData: bytes.buffer,
      format: json.format,
      generatedBy: json.generatedBy,
      convertedBy: json.convertedBy,
      signature: json.signature,
      userDefinedMetadata: json.userDefinedMetadata,
    }),
  );
}

function getModel(): BasicPitch {
  if (!model) model = new BasicPitch(loadGraphModel());
  return model;
}

/** Downmix to mono and resample to 22050 Hz, as the model expects. */
async function resample(input: AudioBuffer, rate: number): Promise<AudioBuffer> {
  const length = Math.ceil(input.duration * rate);
  const offline = new OfflineAudioContext(1, Math.max(1, length), rate);
  const src = offline.createBufferSource();
  src.buffer = input;
  src.connect(offline.destination);
  src.start();
  return offline.startRendering();
}

export interface DetectResult {
  notes: Note[];
  bars: number;
  raw?: RawNote[]; // the notes in seconds, before snapping (used to cut "My voice" from the recording)
}

/**
 * What the recording is:
 *  hum        one voice (humming, singing, whistling) -> one melody
 *  song       a full song or several instruments -> all notes (chords too)
 *  songMelody a full song -> only its top line (the highest note at each moment)
 */
export type DetectMode = 'hum' | 'song' | 'songMelody';


export async function detectNotes(audio: AudioBuffer, tempo: number, onProgress?: (pct: number) => void, mode: DetectMode = 'hum'): Promise<DetectResult> {
  if (mode !== 'hum') return detectSong(audio, tempo, mode === 'songMelody', onProgress);
  // 1) Pitch tracker for a single voice (fast, no model download).
  onProgress?.(0.05);
  const tracked = trackPitch(await resample(audio, TRACK_RATE));
  onProgress?.(0.5);
  const fromTracker = toMelody(tracked, tempo);
  if (fromTracker.notes.length) {
    onProgress?.(1);
    return { ...fromTracker, raw: tracked };
  }

  // 2) Fallback: Basic Pitch.
  const resampled = await resample(audio, MODEL_RATE);
  const frames: number[][] = [];
  const onsets: number[][] = [];
  const contours: number[][] = [];
  await getModel().evaluateModel(
    resampled,
    (f, o, c) => {
      frames.push(...f);
      onsets.push(...o);
      contours.push(...c);
    },
    (p) => onProgress?.(p),
  );

  const events = noteFramesToTime(
    addPitchBendsToNoteEvents(
      contours,
      outputToNotesPoly(frames, onsets, 0.35, 0.2, 8, true, VOICE_MAX_HZ, VOICE_MIN_HZ, true),
    ),
  );
  return { ...toMelody(events, tempo), raw: events };
}

export interface RawNote {
  startTimeSeconds: number;
  durationSeconds: number;
  pitchMidi: number;
  amplitude: number;
}

/** Keeps one note at a time (humming is a single voice) and snaps to the grid. */
export function toMelody(events: RawNote[], tempo: number): DetectResult {
  const beatsPerSec = tempo / 60;
  const strong = events.filter((e) => e.amplitude >= MIN_AMPLITUDE).sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);

  // Remove overlaps: when two notes overlap, keep the louder one.
  const mono: RawNote[] = [];
  for (const e of strong) {
    const prev = mono[mono.length - 1];
    if (prev && e.startTimeSeconds < prev.startTimeSeconds + prev.durationSeconds - 0.03) {
      if (e.amplitude > prev.amplitude) mono[mono.length - 1] = e;
      continue;
    }
    mono.push(e);
  }
  if (!mono.length) return { notes: [], bars: 2 };

  const offset = mono[0].startTimeSeconds;
  const snap = (b: number) => Math.round(b / GRID) * GRID;
  const notes: Note[] = [];
  for (const e of mono) {
    const start = snap((e.startTimeSeconds - offset) * beatsPerSec);
    const duration = Math.max(GRID, snap(e.durationSeconds * beatsPerSec));
    const prev = notes[notes.length - 1];
    if (prev && start < prev.start + prev.duration) {
      if (start <= prev.start) continue;
      prev.duration = start - prev.start;
    }
    // Merge repeated detections of the same pitch that touch each other.
    if (prev && prev.pitch === e.pitchMidi && start === prev.start + prev.duration && e.durationSeconds < 0.12) {
      prev.duration += duration;
      continue;
    }
    notes.push({ id: uid('n'), pitch: Math.round(e.pitchMidi), start, duration, velocity: Math.min(1, 0.55 + e.amplitude * 0.45) });
  }
  return fitBars(notes);
}

function fitBars(notes: Note[]): DetectResult {
  if (!notes.length) return { notes: [], bars: 2 };
  const end = Math.max(...notes.map((n) => n.start + n.duration));
  const bars = Math.min(MAX_BARS, Math.max(1, Math.ceil(end / BEATS_PER_BAR)));
  const limit = bars * BEATS_PER_BAR;
  const kept = notes.filter((n) => n.start < limit);
  kept.forEach((n) => (n.duration = Math.min(n.duration, limit - n.start)));
  return { notes: kept, bars };
}

// ---------- songs (several instruments) ----------

const SONG_MIN_AMPLITUDE = 0.2;

async function runModel(audio: AudioBuffer, onsetThreshold: number, frameThreshold: number, minFrames: number, onProgress?: (pct: number) => void): Promise<RawNote[]> {
  const resampled = await resample(audio, MODEL_RATE);
  const frames: number[][] = [];
  const onsets: number[][] = [];
  const contours: number[][] = [];
  await getModel().evaluateModel(
    resampled,
    (f, o, c) => {
      frames.push(...f);
      onsets.push(...o);
      contours.push(...c);
    },
    (p) => onProgress?.(p),
  );
  return noteFramesToTime(addPitchBendsToNoteEvents(contours, outputToNotesPoly(frames, onsets, onsetThreshold, frameThreshold, minFrames, true, null, null, true)));
}

/** Cuts a long file to its first MAX_SONG_SECONDS. */
function firstPart(audio: AudioBuffer): AudioBuffer {
  if (audio.duration <= MAX_SONG_SECONDS) return audio;
  const length = Math.floor(MAX_SONG_SECONDS * audio.sampleRate);
  const out = new AudioBuffer({ length, numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate });
  for (let c = 0; c < audio.numberOfChannels; c++) out.copyToChannel(audio.getChannelData(c).subarray(0, length), c);
  return out;
}

async function detectSong(audio: AudioBuffer, tempo: number, topLineOnly: boolean, onProgress?: (pct: number) => void): Promise<DetectResult> {
  const part = firstPart(audio);
  const events = (await runModel(part, 0.5, 0.3, 5, (p) => onProgress?.(p * 0.95))).filter((e) => e.amplitude >= SONG_MIN_AMPLITUDE);
  onProgress?.(1);
  const result = topLineOnly ? toTopLine(events, tempo) : toSongNotes(events, tempo);
  return { ...result, raw: events };
}

/** All notes (chords too), snapped to the grid; the first note starts the clip. */
export function toSongNotes(events: RawNote[], tempo: number): DetectResult {
  if (!events.length) return { notes: [], bars: 2 };
  const beatsPerSec = tempo / 60;
  const offset = Math.min(...events.map((e) => e.startTimeSeconds));
  const snap = (b: number) => Math.round(b / GRID) * GRID;
  const seen = new Map<string, Note>();
  for (const e of events.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds)) {
    const pitch = Math.round(e.pitchMidi);
    const start = snap((e.startTimeSeconds - offset) * beatsPerSec);
    const duration = Math.max(GRID, snap(e.durationSeconds * beatsPerSec));
    const key = `${pitch}:${start}`;
    const same = seen.get(key);
    if (same) {
      same.duration = Math.max(same.duration, duration);
      continue;
    }
    seen.set(key, { id: uid('n'), pitch, start, duration, velocity: Math.min(1, 0.45 + e.amplitude * 0.55) });
  }
  // The same pitch must not overlap itself.
  const notes = [...seen.values()].sort((a, b) => a.pitch - b.pitch || a.start - b.start);
  for (let i = 0; i < notes.length - 1; i++) {
    const a = notes[i];
    const b = notes[i + 1];
    if (a.pitch === b.pitch && a.start + a.duration > b.start) a.duration = Math.max(GRID, b.start - a.start);
  }
  return fitBars(dropOvertones(notes).sort((a, b) => a.start - b.start || a.pitch - b.pitch));
}

/** Semitones above a note where its own overtones are often heard as separate notes (3rd, 4th and 5th harmonic). */
const OVERTONES = [19, 24, 28];

/**
 * Removes a note that is only an overtone of a lower note starting at the same time:
 * no louder than it, and the highest note at that moment (inside a chord it is more likely a real note).
 * Octaves (+12) are kept: they are often really played.
 */
function dropOvertones(notes: Note[]): Note[] {
  const together = (a: Note, b: Note) => a !== b && Math.abs(a.start - b.start) <= GRID;
  return notes.filter((n) => {
    const others = notes.filter((m) => together(m, n));
    const isTop = others.every((m) => m.pitch < n.pitch);
    return !(isTop && others.some((m) => OVERTONES.includes(n.pitch - m.pitch) && n.velocity <= m.velocity));
  });
}

/** Only the highest note sounding at each moment: usually the tune people sing along to. */
export function toTopLine(events: RawNote[], tempo: number): DetectResult {
  const all = toSongNotes(events, tempo).notes;
  const byStart = new Map<number, Note>();
  for (const n of all) {
    const cur = byStart.get(n.start);
    if (!cur || n.pitch > cur.pitch) byStart.set(n.start, n);
  }
  const top = [...byStart.values()].sort((a, b) => a.start - b.start);
  const line: Note[] = [];
  for (const n of top) {
    const prev = line[line.length - 1];
    // A lower note that starts while a higher one still sounds is accompaniment: skip it.
    if (prev && n.start < prev.start + prev.duration && n.pitch < prev.pitch) continue;
    if (prev && n.start < prev.start + prev.duration) prev.duration = Math.max(GRID, n.start - prev.start);
    line.push({ ...n });
  }
  return fitBars(line);
}
