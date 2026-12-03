import type { TranscriptSegment } from '@hiremind/shared';

/**
 * Segmento activo para un instante de la grabación (ms desde el inicio de la ronda).
 * Búsqueda binaria sobre segmentos ordenados por startMs: devuelve el último que ya empezó, así en
 * los silencios entre turnos queda resaltado el turno anterior. -1 antes del primero.
 */
export function activeSegmentIndex(segments: readonly TranscriptSegment[], ms: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const segment = segments[mid];
    if (!segment) break;
    if (segment.startMs <= ms) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Segundo de la grabación donde empieza el segmento con ese `index` (evidencia -> audio). */
export function seekSecondsForSegment(
  segments: readonly TranscriptSegment[],
  segmentIndex: number,
): number | null {
  const segment = segments.find((s) => s.index === segmentIndex);
  return segment ? segment.startMs / 1000 : null;
}

/** Ordena por inicio (la API ya los manda así; esto protege la búsqueda binaria). */
export function sortSegments(segments: readonly TranscriptSegment[]): TranscriptSegment[] {
  return [...segments].sort((a, b) => a.startMs - b.startMs || a.index - b.index);
}
