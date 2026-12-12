import * as tf from '@tensorflow/tfjs';
import { BasicPitch, addPitchBendsToNoteEvents, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import type { Note } from '../models';
import { BEATS_PER_BAR, uid } from '../models';
import { trackPitch } from './pitchTrack';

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

export async function detectNotes(audio: AudioBuffer, tempo: number, onProgress?: (pct: number) => void): Promise<DetectResult> {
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
  const end = Math.max(...notes.map((n) => n.start + n.duration));
  const bars = Math.min(8, Math.max(1, Math.ceil(end / BEATS_PER_BAR)));
  return { notes: notes.filter((n) => n.start < bars * BEATS_PER_BAR), bars };
}
