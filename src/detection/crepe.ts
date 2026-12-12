import * as tf from '@tensorflow/tfjs';

/**
 * CREPE (Kim, Salamon, Li, Bello 2018; MIT): a small neural network that hears the pitch of one voice.
 * TF.js port from ml5-data-and-models (MIT). Weights ship as base64 text like Basic Pitch's (public/model/crepe/).
 * Input: 16 kHz audio, 1024-sample frames; output per frame 360 pitch bins of 20 cents (C1 to B7) and how sure it is.
 * We return per frame one pitch candidate [midi, confidence], for the same HMM line as pYIN (pitchTrack.ts).
 */

const RATE = 16000;
const FRAME = 1024;
const BATCH = 128;
/** The network hears every 2nd frame (20 ms); frames between copy their neighbour. Halves the work, notes are ≥ 90 ms. */
const STRIDE = 2;
let model: Promise<tf.LayersModel> | null = null;

function load(): Promise<tf.LayersModel> {
  if (!model)
    model = (async () => {
      const base = `${import.meta.env.BASE_URL}model/crepe/`;
      const [json, b64] = await Promise.all([fetch(`${base}model.json`).then((r) => r.json()), fetch(`${base}weights.b64.txt`).then((r) => r.text())]);
      const bin = atob(b64.trim());
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const specs = json.weightsManifest.flatMap((m: { weights: tf.io.WeightsManifestEntry[] }) => m.weights);
      return tf.loadLayersModel(tf.io.fromMemory(json.modelTopology, specs, bytes.buffer));
    })();
  return model;
}

const CENTS = Float64Array.from({ length: 360 }, (_, i) => 1997.3794084376191 + (7180 / 359) * i);

/** Candidates per frame (frame f starts at f × hop samples, as in pitchTrack). `data` must be 16 kHz mono. */
export async function crepeCandidates(data: Float32Array, hop: number, count: number, skip: boolean[], onProgress?: (p: number) => void): Promise<[number, number][][]> {
  const net = await load();
  const out: [number, number][][] = new Array(count);
  const todo: number[] = [];
  for (let f = 0; f < count; f++) {
    if (skip[f]) out[f] = [];
    else if (f % STRIDE === 0 || skip[f - 1]) todo.push(f);
  }
  for (let b = 0; b < todo.length; b += BATCH) {
    const frames = todo.slice(b, b + BATCH);
    const input = new Float32Array(frames.length * FRAME);
    frames.forEach((f, k) => {
      // Each frame: zero mean, unit spread (as CREPE was trained).
      let mean = 0;
      for (let i = 0; i < FRAME; i++) mean += data[f * hop + i] ?? 0;
      mean /= FRAME;
      let sd = 0;
      for (let i = 0; i < FRAME; i++) sd += ((data[f * hop + i] ?? 0) - mean) ** 2;
      sd = Math.sqrt(sd / FRAME) || 1e-8;
      for (let i = 0; i < FRAME; i++) input[k * FRAME + i] = ((data[f * hop + i] ?? 0) - mean) / sd;
    });
    const act = tf.tidy(() => net.predict(tf.tensor2d(input, [frames.length, FRAME])) as tf.Tensor);
    const a = (await act.data()) as Float32Array;
    act.dispose();
    frames.forEach((f, k) => {
      const row = a.subarray(k * 360, k * 360 + 360);
      let c = 0;
      for (let i = 1; i < 360; i++) if (row[i] > row[c]) c = i;
      let ws = 0;
      let cs = 0;
      for (let i = Math.max(0, c - 4); i < Math.min(360, c + 5); i++) {
        ws += row[i];
        cs += row[i] * CENTS[i];
      }
      const cents = ws ? cs / ws : CENTS[c];
      const hz = 10 * Math.pow(2, cents / 1200);
      out[f] = [[69 + 12 * Math.log2(hz / 440), Math.min(0.99, row[c])]];
    });
    onProgress?.(Math.min(1, (b + BATCH) / Math.max(1, todo.length)));
    await tf.nextFrame();
  }
  for (let f = 0; f < count; f++) if (!out[f]) out[f] = out[f - 1] ?? [];
  return out;
}

export const CREPE_RATE = RATE;
