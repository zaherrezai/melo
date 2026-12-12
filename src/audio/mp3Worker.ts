// Encodes PCM to MP3 off the main thread (LAME, LGPL; loaded only when MP3 is exported).
import { Mp3Encoder } from '@breezystack/lamejs';

interface Job {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  kbps: number;
}

const toInt16 = (f: Float32Array) => {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
};

self.onmessage = (e: MessageEvent<Job>) => {
  const { left, right, sampleRate, kbps } = e.data;
  const enc = new Mp3Encoder(2, sampleRate, kbps);
  const l = toInt16(left);
  const r = toInt16(right);
  const parts: Uint8Array[] = [];
  const BLOCK = 1152 * 20;
  for (let i = 0; i < l.length; i += BLOCK) {
    const chunk = enc.encodeBuffer(l.subarray(i, i + BLOCK), r.subarray(i, i + BLOCK));
    if (chunk.length) parts.push(new Uint8Array(chunk));
    if (i % (BLOCK * 50) === 0) (self as unknown as Worker).postMessage({ progress: i / l.length });
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  (self as unknown as Worker).postMessage({ done: parts });
};
