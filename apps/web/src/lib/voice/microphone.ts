export interface MicFrame {
  readonly pcm: ArrayBuffer;
  readonly rms: number;
}

export interface MicCapture {
  stop(): void;
}

/** Abre el micrófono y entrega bloques PCM 16 kHz de 40 ms. */
export async function startMicrophone(onFrame: (frame: MicFrame) => void): Promise<MicCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule('/worklets/mic-capture.js');
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'mic-capture');
  node.port.onmessage = (event: MessageEvent<MicFrame>) => {
    onFrame(event.data);
  };
  // Conectado a una ganancia en cero para que el grafo lo procese sin sonar.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(node).connect(mute).connect(ctx.destination);

  return {
    stop() {
      node.port.onmessage = null;
      for (const track of stream.getTracks()) track.stop();
      void ctx.close();
    },
  };
}

export interface LevelProbe {
  /** Nivel de entrada [0, 1] para el medidor de la prueba de micrófono. */
  level(): number;
  stop(): void;
}

/**
 * Prueba de micrófono previa a la sala: pide permiso y mide el nivel sin enviar audio a ningún
 * lado. Lanza el error de getUserMedia tal cual (mic-check.ts lo traduce para la UI).
 */
export async function openLevelProbe(): Promise<LevelProbe> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  return {
    level() {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      return Math.min(1, Math.sqrt(sum / buf.length) * 6);
    },
    stop() {
      for (const track of stream.getTracks()) track.stop();
      void ctx.close();
    },
  };
}

/** Prueba de altavoz: dos notas cortas y suaves generadas en el navegador (sin archivos). */
export async function playSpeakerTest(): Promise<void> {
  const ctx = new AudioContext();
  await ctx.resume();
  const gain = ctx.createGain();
  gain.connect(ctx.destination);
  const t0 = ctx.currentTime + 0.05;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(0.18, t0 + 0.04);
  gain.gain.setValueAtTime(0.18, t0 + 0.5);
  gain.gain.linearRampToValueAtTime(0, t0 + 0.7);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(523.25, t0);
  osc.frequency.setValueAtTime(783.99, t0 + 0.28);
  osc.connect(gain);
  osc.start(t0);
  osc.stop(t0 + 0.72);
  await new Promise<void>((resolve) => {
    osc.onended = () => {
      resolve();
    };
  });
  await ctx.close();
}
