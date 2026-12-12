/** Microphone recording. Returns the recording as an AudioBuffer. */
export interface Recording {
  stop(): Promise<AudioBuffer>;
  cancel(): void;
  level(): number; // 0..1, for a simple input meter
}

export async function listMicrophones(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audioinput');
}

/** Asks for permission once so device names become visible. */
export async function requestMicrophoneAccess(): Promise<boolean> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}

export async function startRecording(deviceId: string | null): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-mic-support');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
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

  const cleanup = () => {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };

  return {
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
