/** Microphone recording. Returns the recording as an AudioBuffer. */
export interface Recording {
  stop(): Promise<AudioBuffer>;
  cancel(): void;
  level(): number; // 0..1, for a simple input meter
  /** performance.now() when the recording began (sample 0 of the result). */
  startedAt: number;
}

/**
 * Why the microphone can or cannot be used here:
 * ok, frame (the page is embedded somewhere that does not allow the microphone, e.g. a preview),
 * insecure (opened over plain http from another computer), unsupported (old browser), denied (the user said no).
 */
export type MicStatus = 'ok' | 'frame' | 'insecure' | 'unsupported' | 'denied' | 'notfound';

const inFrame = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();

export async function micStatus(): Promise<MicStatus> {
  if (!window.isSecureContext) return 'insecure';
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return 'unsupported';
  const policy = (document as unknown as { permissionsPolicy?: { allowsFeature(f: string): boolean }; featurePolicy?: { allowsFeature(f: string): boolean } });
  const fp = policy.permissionsPolicy ?? policy.featurePolicy;
  if (fp && !fp.allowsFeature('microphone')) return 'frame';
  try {
    const p = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (p?.state === 'denied') return inFrame ? 'frame' : 'denied';
  } catch {
    /* some browsers cannot query the microphone permission */
  }
  return 'ok';
}

/** Turns a getUserMedia error into a MicStatus. */
export function micErrorStatus(e: unknown): MicStatus {
  const name = (e as Error)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return inFrame ? 'frame' : 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'notfound'; // no device / chosen device gone
  return 'unsupported';
}

export async function listMicrophones(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audioinput');
}

/** Asks for permission once so device names become visible. */
export async function requestMicrophoneAccess(): Promise<MicStatus> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    return 'ok';
  } catch (e) {
    return micErrorStatus(e);
  }
}

export async function startRecording(deviceId: string | null, opts: { echoCancel?: boolean } = {}): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-mic-support');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      // Music, not a phone call: noise suppression cuts short mouth-drum sounds ("ts", "k") as "noise",
      // and automatic gain makes every hit equally loud, so all three are off.
      // Echo cancellation only while the app plays along (it removes our own beat from the microphone).
      echoCancellation: opts.echoCancel ?? false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const levelData = new Float32Array(analyser.fftSize);

  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.start();
  const startedAt = performance.now();

  const cleanup = () => {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };

  return {
    startedAt,
    level() {
      analyser.getFloatTimeDomainData(levelData);
      let sum = 0;
      for (const v of levelData) sum += v * v;
      return Math.min(1, Math.sqrt(sum / levelData.length) * 4);
    },
    cancel() {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      cleanup();
    },
    stop() {
      return new Promise<AudioBuffer>((resolve, reject) => {
        recorder.onstop = async () => {
          try {
            const blob = new Blob(chunks, { type: recorder.mimeType });
            const decodeCtx = new AudioContext();
            const buf = await decodeCtx.decodeAudioData(await blob.arrayBuffer());
            void decodeCtx.close();
            resolve(buf);
          } catch (e) {
            reject(e);
          } finally {
            cleanup();
          }
        };
        recorder.stop();
      });
    },
  };
}
