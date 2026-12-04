import {
  COMPARE_MAX_SELECTED,
  verdictSchema,
  type JobCandidateCompareItem,
  type ReportFinding,
  type ReportPartKey,
  type ResolvedEvidence,
  type Verdict,
} from '@hiremind/shared';

/**
 * Lógica pura de "Comparar candidatos" (sin React): qué partes mostrar, quién gana cada fila,
 * selección por defecto y en la URL, orden del ranking y el enlace a una evidencia del informe.
 */

// ---------------------------------------------------------------------------------------------
// Partes: se recorren las del informe, nunca una lista fija
// ---------------------------------------------------------------------------------------------

/**
 * Claves de las partes presentes en los informes, en el orden en que las guarda el primer
 * informe que las trae. Una parte nueva del informe aparece sola en la matriz y el ranking.
 */
export function partKeysOf(
  items: readonly Pick<JobCandidateCompareItem, 'parts'>[],
): ReportPartKey[] {
  const keys: ReportPartKey[] = [];
  for (const item of items) {
    for (const part of item.parts) {
      if (!keys.includes(part.key)) keys.push(part.key);
    }
  }
  return keys;
}

export function partScore(item: Pick<JobCandidateCompareItem, 'parts'>, key: ReportPartKey) {
  return item.parts.find((p) => p.key === key)?.score ?? null;
}

/** Peso de la parte (%) según la vacante; el mismo para todos los informes de la vacante. */
export function partWeight(
  items: readonly Pick<JobCandidateCompareItem, 'parts'>[],
  key: ReportPartKey,
): number | null {
  for (const item of items) {
    const part = item.parts.find((p) => p.key === key);
    if (part) return part.weight;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Mejor valor por fila
// ---------------------------------------------------------------------------------------------

const VERDICTS: readonly Verdict[] = verdictSchema.options;

/** Rango del veredicto: más alto es mejor; null sin veredicto. */
export function verdictRank(verdict: Verdict | null): number | null {
  return verdict === null ? null : VERDICTS.length - VERDICTS.indexOf(verdict);
}

/**
 * Posiciones con el mejor valor (el más alto). Sin marca si hay menos de dos valores o si todos
 * empatan: "mejor" solo cuando de verdad separa a alguien. Los empates en la cima se marcan todos.
 */
export function bestIndexes(values: readonly (number | null)[]): Set<number> {
  const present = values.filter((v): v is number => v !== null);
  if (present.length < 2) return new Set();
  const max = Math.max(...present);
  if (present.every((v) => v === max) && present.length === values.length) return new Set();
  const out = new Set<number>();
  values.forEach((v, i) => {
    if (v === max) out.add(i);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Selección (2 a 4) y su forma en la URL
// ---------------------------------------------------------------------------------------------

/** Por defecto: los mejores por puntaje ponderado (la lista ya viene ordenada así). */
export function defaultSelection(
  items: readonly Pick<JobCandidateCompareItem, 'interviewId'>[],
  count = 3,
): string[] {
  return items.slice(0, Math.min(count, COMPARE_MAX_SELECTED)).map((i) => i.interviewId);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `?ids=a,b,c` -> ids válidos que existen en la lista (lista blanca), sin repetir y como mucho
 * COMPARE_MAX_SELECTED. Si quedan menos de dos, la selección por defecto.
 */
export function parseSelection(
  raw: string | null,
  items: readonly Pick<JobCandidateCompareItem, 'interviewId'>[],
): string[] {
  const known = new Set(items.map((i) => i.interviewId));
  const ids: string[] = [];
  for (const part of (raw ?? '').split(',')) {
    const id = part.trim().toLowerCase();
    if (UUID.test(id) && known.has(id) && !ids.includes(id)) ids.push(id);
    if (ids.length === COMPARE_MAX_SELECTED) break;
  }
  return ids.length >= 2 ? ids : defaultSelection(items);
}

/** Alterna un candidato respetando el máximo; devuelve la misma lista si no se puede. */
export function toggleSelection(selected: readonly string[], id: string): string[] {
  if (selected.includes(id)) return selected.filter((s) => s !== id);
  if (selected.length >= COMPARE_MAX_SELECTED) return [...selected];
  return [...selected, id];
}

/** Columnas en el orden del ranking (no en el de los clics). */
export function selectedItems<T extends Pick<JobCandidateCompareItem, 'interviewId'>>(
  items: readonly T[],
  selected: readonly string[],
): T[] {
  return items.filter((i) => selected.includes(i.interviewId));
}

// ---------------------------------------------------------------------------------------------
// Ranking ordenable
// ---------------------------------------------------------------------------------------------

export type RankKey = 'name' | 'score' | 'verdict' | `part:${string}`;
export type RankDirection = 'ascending' | 'descending';

function rankValue(item: JobCandidateCompareItem, key: RankKey): string | number | null {
  if (key === 'name') return item.candidateName.toLocaleLowerCase();
  if (key === 'score') return item.score;
  if (key === 'verdict') return verdictRank(item.verdict);
  const partKey = key.slice('part:'.length);
  return item.parts.find((p) => p.key === partKey)?.score ?? null;
}

/** Orden estable; null siempre al final, sin importar la dirección. */
export function sortRanking(
  items: readonly JobCandidateCompareItem[],
  key: RankKey,
  direction: RankDirection,
): JobCandidateCompareItem[] {
  const sign = direction === 'ascending' ? 1 : -1;
  return [...items].sort((a, b) => {
    const va = rankValue(a, key);
    const vb = rankValue(b, key);
    if (va === null && vb === null) return a.candidateName.localeCompare(b.candidateName);
    if (va === null) return 1;
    if (vb === null) return -1;
    const diff =
      typeof va === 'string' || typeof vb === 'string'
        ? String(va).localeCompare(String(vb))
        : va - vb;
    return diff === 0 ? a.candidateName.localeCompare(b.candidateName) : diff * sign;
  });
}

/** Texto empieza ascendente, números descendente; repetir la columna invierte. */
export function nextRankSort(
  current: { key: RankKey; direction: RankDirection },
  key: RankKey,
): { key: RankKey; direction: RankDirection } {
  if (current.key === key) {
    return { key, direction: current.direction === 'ascending' ? 'descending' : 'ascending' };
  }
  return { key, direction: key === 'name' ? 'ascending' : 'descending' };
}

// ---------------------------------------------------------------------------------------------
// Enlace a una evidencia del informe completo (`?ev=s.0.1`)
// ---------------------------------------------------------------------------------------------

export const EVIDENCE_PARAM = 'ev';

export interface EvidencePointer {
  readonly side: 'strengths' | 'concerns';
  readonly finding: number;
  readonly evidence: number;
}

export function evidenceParam(pointer: EvidencePointer): string {
  return `${pointer.side === 'strengths' ? 's' : 'c'}.${String(pointer.finding)}.${String(pointer.evidence)}`;
}

/** Valor del parámetro en lista blanca (`s|c`.`n`.`n`); null si no cuadra. */
export function parseEvidenceParam(raw: string | null): EvidencePointer | null {
  const match = /^([sc])\.(\d{1,2})\.(\d{1,2})$/.exec(raw ?? '');
  if (!match) return null;
  return {
    side: match[1] === 's' ? 'strengths' : 'concerns',
    finding: Number(match[2]),
    evidence: Number(match[3]),
  };
}

export function interviewEvidenceHref(interviewId: string, pointer: EvidencePointer): string {
  return `/app/interviews/${encodeURIComponent(interviewId)}?${EVIDENCE_PARAM}=${evidenceParam(pointer)}#report`;
}

/** La evidencia a la que apunta el enlace dentro de la narrativa (null si ya no existe). */
export function resolveEvidencePointer(
  narrative: { strengths: readonly ReportFinding[]; concerns: readonly ReportFinding[] } | null,
  pointer: EvidencePointer | null,
): ResolvedEvidence | null {
  if (!narrative || !pointer) return null;
  return narrative[pointer.side][pointer.finding]?.evidence[pointer.evidence] ?? null;
}

// ---------------------------------------------------------------------------------------------
// Paleta de comandos: ¿estoy en una vacante?
// ---------------------------------------------------------------------------------------------

const JOB_PATH =
  /^\/app\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

/** Id de la vacante abierta (ficha o comparación), o null fuera de una vacante. */
export function jobIdFromPath(pathname: string): string | null {
  return JOB_PATH.exec(pathname)?.[1]?.toLowerCase() ?? null;
}
