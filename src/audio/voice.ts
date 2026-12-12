import * as Tone from 'tone';
import { addPack } from './packs';
import { audioBufferToWav } from './export';
import type { RawNote } from '../detection/basicPitch';

/**
 * VoiceSource: the user's own hum, played as an instrument ("My voice").
 * The longest steady note of the last recording is cut out, cleaned up and stored as a one-sample
 * sound pack, so it is kept in the browser like any other pack and every Sound Palette setting works on it.
 */
const RATE = 32000;
const MAX_SECONDS = 2.5;
const MIN_SECONDS = 0.2;
export const VOICE_SOUND_ID = 'my-voice:voice';

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Returns true when "My voice" was made (or updated) from this recording. */
export async function makeVoiceSound(audio: AudioBuffer, notes: RawNote[]): Promise<boolean> {
  const best = notes.filter((n) => n.durationSeconds >= MIN_SECONDS).sort((a, b) => b.durationSeconds - a.durationSeconds)[0];
  if (!best) return false;
  const start = best.startTimeSeconds + 0.02;
  const seconds = Math.min(MAX_SECONDS, best.durationSeconds - 0.02);

  // Cut, make mono and resample in one offline render.
  const ctx = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE);
  const src = ctx.createBufferSource();
  src.buffer = audio;
  src.connect(ctx.destination);
  src.start(0, start, seconds);
  const cut = await ctx.startRendering();

  const data = cut.getChannelData(0);
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  if (peak < 0.01) return false;
  const gain = 0.9 / peak;
  const fadeIn = Math.floor(0.01 * RATE);
  const fadeOut = Math.floor(0.08 * RATE);
  for (let i = 0; i < data.length; i++) {
    let g = gain;
    if (i < fadeIn) g *= i / fadeIn;
    if (i > data.length - fadeOut) g *= (data.length - i) / fadeOut;
    data[i] *= g;
  }

  const note = Tone.Frequency(Math.round(best.pitchMidi), 'midi').toNote();
  const name = { en: 'My voice', fa: 'صدای خودم' };
  await addPack({
    format: 'melo-pack',
    version: 1,
    id: 'my-voice',
    name,
    description: { en: 'Made from your last hum.', fa: 'ساخته‌شده از آخرین زمزمه‌ی تو.' },
    license: 'Your own recording',
    sampleSets: { voice: { files: { [note]: await toBase64(audioBufferToWav(cut)) } } },
    sounds: [
      { id: 'voice', icon: 'mic', category: 'other', kind: 'sampler', samples: 'voice', glide: { oscillator: 'sine' }, volume: -6, name, params: { attack: 0.03, release: 0.3 } },
    ],
  });
  return true;
}
