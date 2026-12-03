export interface LatencySummary {
  readonly count: number;
  readonly last: number | null;
  readonly p50: number | null;
  readonly p95: number | null;
}

/** Percentil por el método "nearest rank". */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? null;
}

export function summarize(samples: readonly number[]): LatencySummary {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: samples.length,
    last: samples.at(-1) ?? null,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
  };
}

/**
 * Mide el tiempo entre el fin del habla del candidato y el primer audio del entrevistador.
 * El fin del habla es el último frame del micrófono con energía sobre el umbral
 * mientras el avatar NO estaba hablando (para no contar el eco de su propia voz).
 */
export class TurnLatencyTracker {
  private lastVoiceAt: number | null = null;
  private candidateSpoke = false;
  private modelTurnActive = false;
  private readonly samples: number[] = [];

  constructor(private readonly voiceThreshold = 0.015) {}

  onMicFrame(rms: number, now: number, avatarPlaying: boolean): void {
    if (avatarPlaying || this.modelTurnActive) return;
    if (rms >= this.voiceThreshold) {
      this.lastVoiceAt = now;
      this.candidateSpoke = true;
    }
  }

  /** Llamar con cada chunk de audio del entrevistador. Devuelve la latencia si abre un turno. */
  onModelAudio(now: number): number | null {
    if (this.modelTurnActive) return null;
    this.modelTurnActive = true;
    if (!this.candidateSpoke || this.lastVoiceAt === null) return null;
    const latency = Math.max(0, now - this.lastVoiceAt);
    this.samples.push(latency);
    this.candidateSpoke = false;
    return latency;
  }

  /** Fin del turno del entrevistador (turn_complete o interrupción). */
  onModelTurnEnd(): void {
    this.modelTurnActive = false;
  }

  summary(): LatencySummary {
    return summarize(this.samples);
  }
}
