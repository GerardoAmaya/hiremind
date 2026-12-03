/** Resumen de latencias de turno (fin del habla del candidato -> primer audio del entrevistador). */
export interface LatencySummary {
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
  readonly samples: number;
}

/** Percentil por rango más cercano (nearest-rank). `sorted` debe venir ordenado ascendente. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index] ?? null;
}

// Muestras absurdas (relojes, pausas largas del candidato) no son latencia del sistema.
const MAX_SAMPLE_MS = 30_000;

export class LatencyMeter {
  private readonly values: number[] = [];

  record(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0 || ms > MAX_SAMPLE_MS) return;
    this.values.push(Math.round(ms));
  }

  summary(): LatencySummary {
    const sorted = [...this.values].sort((a, b) => a - b);
    return {
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      samples: sorted.length,
    };
  }
}
