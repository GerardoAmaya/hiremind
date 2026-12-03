import { VOICE_INPUT_SAMPLE_RATE, VOICE_OUTPUT_SAMPLE_RATE } from '@hiremind/shared';

/** Frecuencia de la grabación: la del audio del entrevistador. */
export const RECORDING_SAMPLE_RATE = VOICE_OUTPUT_SAMPLE_RATE;

// Bloques de 1 s: la memoria crece con la duración real, no con el tope.
const BLOCK_SAMPLES = RECORDING_SAMPLE_RATE;

/** PCM 16-bit LE -> Int16Array (copia: los Buffer de ws pueden estar desalineados). */
export function pcmToSamples(pcm: Buffer): Int16Array {
  const out = new Int16Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = pcm.readInt16LE(i * 2);
  return out;
}

/**
 * Remuestreo lineal. Suficiente para una grabación de voz de revisión (no para análisis).
 */
export function resampleLinear(input: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate || input.length === 0) return input.slice();
  const outLength = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Int16Array(outLength);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    const a = input[Math.min(i0, input.length - 1)] ?? 0;
    const b = input[i1] ?? 0;
    out[i] = Math.round(a + (b - a) * frac);
  }
  return out;
}

class Channel {
  private readonly blocks = new Map<number, Int16Array>();
  /** Muestra siguiente a la última escrita (fin del audio de este canal). */
  end = 0;

  constructor(private readonly maxSamples: number) {}

  /** Escribe a partir de `start`. Lo que pase del tope se descarta. Devuelve el nuevo fin. */
  write(start: number, samples: Int16Array): number {
    const from = Math.max(0, Math.floor(start));
    const count = Math.max(0, Math.min(samples.length, this.maxSamples - from));
    for (let i = 0; i < count; i++) {
      const pos = from + i;
      const blockIndex = Math.floor(pos / BLOCK_SAMPLES);
      let block = this.blocks.get(blockIndex);
      if (!block) {
        block = new Int16Array(BLOCK_SAMPLES);
        this.blocks.set(blockIndex, block);
      }
      block[pos % BLOCK_SAMPLES] = samples[i] ?? 0;
    }
    if (count > 0) this.end = Math.max(this.end, from + count);
    return this.end;
  }

  /** Borra todo lo programado desde `from` en adelante. */
  truncate(from: number): void {
    const cut = Math.max(0, Math.floor(from));
    if (cut >= this.end) return;
    for (let pos = cut; pos < this.end; pos++) {
      const block = this.blocks.get(Math.floor(pos / BLOCK_SAMPLES));
      if (block) block[pos % BLOCK_SAMPLES] = 0;
    }
    this.end = cut;
  }

  sample(pos: number): number {
    return this.blocks.get(Math.floor(pos / BLOCK_SAMPLES))?.[pos % BLOCK_SAMPLES] ?? 0;
  }
}

/**
 * Línea de tiempo estéreo en memoria a 24 kHz: izquierda = candidato, derecha = entrevistador.
 * Las posiciones se expresan en ms desde el inicio de la sesión.
 */
export class RecordingTimeline {
  private readonly left: Channel;
  private readonly right: Channel;
  private hasAudio = false;

  constructor(maxDurationMs: number) {
    const maxSamples = Math.ceil((maxDurationMs / 1000) * RECORDING_SAMPLE_RATE);
    this.left = new Channel(maxSamples);
    this.right = new Channel(maxSamples);
  }

  /**
   * Audio del candidato (16 kHz) recibido en `nowMs`. Se coloca para que termine en `nowMs`,
   * sin pisar el audio anterior del candidato (si llega en ráfaga, se encadena).
   */
  addCandidate(pcm16k: Buffer, nowMs: number): void {
    const samples = resampleLinear(
      pcmToSamples(pcm16k),
      VOICE_INPUT_SAMPLE_RATE,
      RECORDING_SAMPLE_RATE,
    );
    if (samples.length === 0) return;
    const start = Math.max(this.left.end, msToSamples(nowMs) - samples.length);
    this.left.write(start, samples);
    this.hasAudio = true;
  }

  /**
   * Audio del entrevistador (24 kHz) recibido en `nowMs`: se programa en max(ahora, fin del
   * audio anterior del entrevistador), igual que lo reproduce el navegador.
   * Devuelve el ms en que termina de sonar.
   */
  addInterviewer(pcm24k: Buffer, nowMs: number): number {
    const samples = pcmToSamples(pcm24k);
    if (samples.length > 0) {
      const start = Math.max(this.right.end, msToSamples(nowMs));
      this.right.write(start, samples);
      this.hasAudio = true;
    }
    return this.interviewerEndMs(nowMs);
  }

  /** Interrupción: se descarta lo que el navegador ya no va a reproducir (después de `nowMs`). */
  interrupt(nowMs: number): void {
    this.right.truncate(msToSamples(nowMs));
  }

  /** Ms en que termina de sonar el audio programado del entrevistador (al menos `nowMs`). */
  interviewerEndMs(nowMs: number): number {
    return Math.max(nowMs, (this.right.end / RECORDING_SAMPLE_RATE) * 1000);
  }

  get empty(): boolean {
    return !this.hasAudio;
  }

  get totalSamples(): number {
    return Math.max(this.left.end, this.right.end);
  }

  get durationMs(): number {
    return Math.round((this.totalSamples / RECORDING_SAMPLE_RATE) * 1000);
  }

  /** PCM s16le estéreo intercalado, en trozos de hasta `chunkSamples` muestras por canal. */
  *interleaved(chunkSamples = BLOCK_SAMPLES): Generator<Buffer> {
    const total = this.totalSamples;
    for (let offset = 0; offset < total; offset += chunkSamples) {
      const count = Math.min(chunkSamples, total - offset);
      const buf = Buffer.alloc(count * 4);
      for (let i = 0; i < count; i++) {
        buf.writeInt16LE(this.left.sample(offset + i), i * 4);
        buf.writeInt16LE(this.right.sample(offset + i), i * 4 + 2);
      }
      yield buf;
    }
  }

  /** Muestra de un canal (para tests). */
  sampleAt(channel: 'left' | 'right', index: number): number {
    return (channel === 'left' ? this.left : this.right).sample(index);
  }
}

function msToSamples(ms: number): number {
  return Math.max(0, Math.round((ms / 1000) * RECORDING_SAMPLE_RATE));
}
