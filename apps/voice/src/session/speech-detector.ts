/**
 * Detector de fin de habla por energía (RMS) sobre el PCM entrante. Solo sirve para medir
 * latencia y animar el estado "pensando"; el turno real lo decide el VAD del proveedor.
 * Módulo puro: recibe el tiempo de cada frame, no lee relojes.
 */

export interface SpeechDetectorOptions {
  /** RMS normalizado (0..1) a partir del cual un frame cuenta como voz. */
  readonly threshold?: number;
  /** Silencio continuo que cierra el habla (ms). */
  readonly hangoverMs?: number;
  /** Voz mínima acumulada para considerar que hubo habla (descarta clics). */
  readonly minSpeechMs?: number;
  readonly sampleRate?: number;
}

export type SpeechEvent =
  | { readonly type: 'speech_start'; readonly atMs: number }
  /** `atMs` = final del último frame con voz (no el momento de la detección). */
  | { readonly type: 'speech_end'; readonly atMs: number };

/** RMS normalizado de PCM 16-bit little-endian mono. */
export function pcmRms(pcm: Buffer): number {
  const samples = Math.floor(pcm.length / 2);
  if (samples === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const v = pcm.readInt16LE(i * 2) / 0x8000;
    sum += v * v;
  }
  return Math.sqrt(sum / samples);
}

export class SpeechDetector {
  private readonly threshold: number;
  private readonly hangoverMs: number;
  private readonly minSpeechMs: number;
  private readonly sampleRate: number;

  private voicedMs = 0;
  private started = false;
  private startAt = 0;
  private lastVoiceEndAt: number | undefined;

  constructor(options: SpeechDetectorOptions = {}) {
    this.threshold = options.threshold ?? 0.015;
    this.hangoverMs = options.hangoverMs ?? 350;
    this.minSpeechMs = options.minSpeechMs ?? 120;
    this.sampleRate = options.sampleRate ?? 16_000;
  }

  /** true mientras hay habla en curso (aunque esté en la ventana de silencio). */
  get speaking(): boolean {
    return this.started;
  }

  /**
   * Procesa un frame que terminó de llegar en `nowMs`. Devuelve los eventos que provoca.
   */
  push(pcm: Buffer, nowMs: number): SpeechEvent[] {
    const durationMs = (pcm.length / 2 / this.sampleRate) * 1000;
    const frameStart = nowMs - durationMs;
    const events: SpeechEvent[] = [];

    if (pcmRms(pcm) >= this.threshold) {
      // Voz interrumpida por un silencio largo antes de llegar al mínimo: empieza de cero.
      if (
        !this.started &&
        this.lastVoiceEndAt !== undefined &&
        frameStart - this.lastVoiceEndAt >= this.hangoverMs
      ) {
        this.voicedMs = 0;
      }
      if (this.voicedMs === 0) this.startAt = frameStart;
      this.voicedMs += durationMs;
      this.lastVoiceEndAt = nowMs;
      if (!this.started && this.voicedMs >= this.minSpeechMs) {
        this.started = true;
        events.push({ type: 'speech_start', atMs: this.startAt });
      }
      return events;
    }

    if (this.lastVoiceEndAt !== undefined && nowMs - this.lastVoiceEndAt >= this.hangoverMs) {
      if (this.started) events.push({ type: 'speech_end', atMs: this.lastVoiceEndAt });
      this.reset();
    }
    return events;
  }

  /**
   * Cierra el habla en curso sin esperar la ventana de silencio (p. ej. el entrevistador ya
   * respondió). Devuelve el final del último frame con voz, o undefined si no había habla.
   */
  flush(): number | undefined {
    const end = this.started ? this.lastVoiceEndAt : undefined;
    this.reset();
    return end;
  }

  private reset(): void {
    this.started = false;
    this.voicedMs = 0;
    this.lastVoiceEndAt = undefined;
  }
}
