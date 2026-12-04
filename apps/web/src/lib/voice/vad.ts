/**
 * F7 · Detector de voz del navegador (por energía) para la cascada de respaldo: decide cuándo el
 * candidato empieza y termina de hablar y el gateway transcribe solo ese tramo.
 *
 * Se eligió energía y no un VAD neuronal (@ricky0123/vad-web): ese paquete trae onnxruntime-web
 * (~10 MB de WASM por descargar en el momento del corte) para algo que aquí basta con energía y
 * un piso de ruido adaptativo. Sin dependencias nuevas ni cambios de CSP.
 *
 * Mientras suena la voz del entrevistador el umbral sube (`bargeInFactor`): así el eco que se cuela
 * por los altavoces no lo interrumpe, pero hablar claramente encima sí.
 */
export interface EnergyVadOptions {
  /** RMS mínimo para considerar voz (0-1). */
  readonly minRms?: number;
  /** La voz debe superar el piso de ruido por este factor. */
  readonly ratio?: number;
  /** Voz continua necesaria para abrir el turno (evita clics y toses). */
  readonly minSpeechMs?: number;
  /** Silencio que cierra el turno (no corta las pausas para pensar). */
  readonly hangoverMs?: number;
  /** Factor extra del umbral mientras habla el entrevistador. */
  readonly bargeInFactor?: number;
}

export type VadEvent = 'start' | 'end';

export class EnergyVad {
  private noise = 0.004;
  private speaking = false;
  private voicedMs = 0;
  private silentMs = 0;
  private readonly minRms: number;
  private readonly ratio: number;
  private readonly minSpeechMs: number;
  private readonly hangoverMs: number;
  private readonly bargeInFactor: number;

  constructor(options: EnergyVadOptions = {}) {
    this.minRms = options.minRms ?? 0.015;
    this.ratio = options.ratio ?? 3;
    this.minSpeechMs = options.minSpeechMs ?? 160;
    this.hangoverMs = options.hangoverMs ?? 1_200;
    this.bargeInFactor = options.bargeInFactor ?? 2.5;
  }

  get active(): boolean {
    return this.speaking;
  }

  /** Procesa un bloque del micrófono; devuelve 'start' / 'end' al cambiar de estado. */
  push(
    rms: number,
    frameMs: number,
    context: { readonly ttsPlaying?: boolean } = {},
  ): VadEvent | null {
    const threshold =
      Math.max(this.minRms, this.noise * this.ratio) *
      (context.ttsPlaying && !this.speaking ? this.bargeInFactor : 1);
    if (rms >= threshold) {
      this.silentMs = 0;
      this.voicedMs += frameMs;
      if (!this.speaking && this.voicedMs >= this.minSpeechMs) {
        this.speaking = true;
        return 'start';
      }
      return null;
    }
    if (!this.speaking) {
      this.voicedMs = 0;
      // Piso de ruido: solo aprende fuera del habla.
      this.noise = Math.min(0.05, Math.max(0.002, this.noise * 0.95 + rms * 0.05));
      return null;
    }
    this.silentMs += frameMs;
    if (this.silentMs >= this.hangoverMs) {
      this.reset();
      return 'end';
    }
    return null;
  }

  /** Corta el turno en curso (p. ej. al silenciar). Devuelve 'end' si había uno abierto. */
  cut(): VadEvent | null {
    if (!this.speaking) return null;
    this.reset();
    return 'end';
  }

  private reset(): void {
    this.speaking = false;
    this.voicedMs = 0;
    this.silentMs = 0;
  }
}
