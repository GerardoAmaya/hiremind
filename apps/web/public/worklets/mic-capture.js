// AudioWorklet: captura el micrófono, lo baja a 16 kHz mono y lo envía en bloques de 40 ms
// como PCM 16-bit, junto con su energía RMS (para medir el fin del habla).
const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 640; // 40 ms a 16 kHz

class MicCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE;
    this.pos = 0;
    this.acc = 0;
    this.n = 0;
    this.chunk = new Int16Array(CHUNK_SAMPLES);
    this.idx = 0;
    this.sumSq = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      // Decimación con promedio (filtro pasa-bajos simple).
      this.acc += channel[i];
      this.n += 1;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        const s = Math.max(-1, Math.min(1, this.acc / this.n));
        this.acc = 0;
        this.n = 0;
        this.sumSq += s * s;
        this.chunk[this.idx++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.idx === CHUNK_SAMPLES) {
          const rms = Math.sqrt(this.sumSq / CHUNK_SAMPLES);
          const out = this.chunk;
          this.port.postMessage({ pcm: out.buffer, rms }, [out.buffer]);
          this.chunk = new Int16Array(CHUNK_SAMPLES);
          this.idx = 0;
          this.sumSq = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('mic-capture', MicCaptureProcessor);
