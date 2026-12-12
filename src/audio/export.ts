import { isDrumSound } from './instruments';
import { Midi } from '@tonejs/midi';
import type { Project } from '../models';
import { BEATS_PER_BAR } from '../models';
import { renderSong } from './engine';

/** 16-bit PCM WAV encoder. */
export function audioBufferToWav(buffer: AudioBuffer): Blob {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  const bytesPerSample = 2;
  const dataSize = length * channels * bytesPerSample;
  const view = new DataView(new ArrayBuffer(44 + dataSize));
  const writeStr = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < channels; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

export async function exportWav(project: Project): Promise<Blob> {
  return audioBufferToWav(await renderSong(project));
}

/** MP3 (192 or 320 kbps), encoded in a worker so the page stays responsive. */
export async function exportMp3(project: Project, kbps: 192 | 320 = 320): Promise<Blob> {
  const buffer = await renderSong(project);
  const left = buffer.getChannelData(0).slice();
  const right = (buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0)).slice();
  const worker = new Worker(new URL('./mp3Worker.ts', import.meta.url), { type: 'module' });
  try {
    const parts = await new Promise<Uint8Array[]>((resolve, reject) => {
      worker.onmessage = (e) => e.data.done && resolve(e.data.done);
      worker.onerror = (e) => reject(e);
      worker.postMessage({ left, right, sampleRate: buffer.sampleRate, kbps }, [left.buffer, right.buffer]);
    });
    return new Blob(parts as BlobPart[], { type: 'audio/mpeg' });
  } finally {
    worker.terminate();
  }
}

/** One MIDI track per row; repeats and higher/lower are written out as real notes. */
export function exportMidi(project: Project): Blob {
  const midi = new Midi();
  midi.header.setTempo(project.tempo);
  const secPerBeat = 60 / project.tempo;
  const patterns = new Map(project.patterns.map((p) => [p.id, p]));

  for (const track of project.tracks) {
    const mt = midi.addTrack();
    mt.name = track.name;
    const clips = project.clips.filter((c) => c.trackId === track.id);
    // A row of drum clips goes on MIDI channel 10 (index 9), where other programs expect drums.
    if (clips.length && clips.every((c) => isDrumSound(patterns.get(c.patternId)?.presetId ?? ''))) mt.channel = 9;
    for (const clip of clips) {
      const pattern = patterns.get(clip.patternId);
      if (!pattern) continue;
      const drums = isDrumSound(pattern.presetId);
      const limit = clip.length * BEATS_PER_BAR;
      for (const n of pattern.notes) {
        if (n.start >= limit) continue;
        const beat = clip.start * BEATS_PER_BAR + n.start;
        mt.addNote({
          midi: Math.max(0, Math.min(127, n.pitch + (drums ? 0 : clip.transpose))),
          time: beat * secPerBeat,
          duration: n.duration * secPerBeat,
          velocity: n.velocity,
        });
      }
    }
  }
  return new Blob([new Uint8Array(midi.toArray())], { type: 'audio/midi' });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
