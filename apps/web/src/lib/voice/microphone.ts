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
