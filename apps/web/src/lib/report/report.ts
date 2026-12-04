import {
  BLOCKING_REVIEW_REASONS,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  reportAdjustmentRequestSchema,
  VERDICT_SCORE_BANDS,
  verdictSchema,
  type ChallengeTemplateKey,
  type EvaluationMode,
  type JobComparisonItem,
  type ReportAdjustmentRequest,
  type ReportAdjustmentTarget,
  type ReportEvidenceKind,
  type ReportPart,
  type ReportPartKey,
  type ReportReviewReason,
  type ReportView,
  type ResolvedEvidence,
  type Verdict,
} from '@hiremind/shared';
import { gradeFamily, type GradeFamily } from '@/lib/grading/grading';

export const REPORT_ANCHOR = 'report';
export const PART_KEYS: readonly ReportPartKey[] = ['behavioral', 'tests', 'review', 'defense'];
/** Modo TECHNICAL_INTERVIEW: solo la ronda conductual y la entrevista técnica. */
export const TECHNICAL_PART_KEYS: readonly ReportPartKey[] = ['behavioral', 'technical'];

/** Partes del informe según el modo de evaluación de la vacante. */
export function partKeysFor(mode: EvaluationMode): readonly ReportPartKey[] {
  return mode === 'TECHNICAL_INTERVIEW' ? TECHNICAL_PART_KEYS : PART_KEYS;
}
export const VERDICTS: readonly Verdict[] = verdictSchema.options;

// ---------------------------------------------------------------------------------------------
// Veredicto y puntaje
// ---------------------------------------------------------------------------------------------

export type VerdictTone = 'pass' | 'candidate' | 'amber' | 'fail';

/** Tono de cada veredicto (siempre acompañado del nombre). */
export const VERDICT_TONE: Readonly<Record<Verdict, VerdictTone>> = {
  STRONG_HIRE: 'pass',
  HIRE: 'pass',
  NO_HIRE: 'amber',
  STRONG_NO_HIRE: 'fail',
};

/** Bandas del contrato en el orden del veredicto (de mejor a peor). */
export function verdictBands(): { key: Verdict; min: number; max: number; tone: VerdictTone }[] {
  return VERDICTS.map((key) => ({ key, ...VERDICT_SCORE_BANDS[key], tone: VERDICT_TONE[key] }));
}

/** Puntaje con un decimal como máximo, sin ceros de sobra ("72.5", "80"). */
export function formatScore(score: number | null): string {
  if (score === null) return '—';
  return (Math.round(score * 10) / 10).toString();
}

/** Puntos que aporta cada parte al total (puntaje × peso efectivo). */
export function contributions(parts: readonly ReportPart[]): Record<ReportPartKey, number> {
  const out: Record<ReportPartKey, number> = {
    behavioral: 0,
    tests: 0,
    review: 0,
    defense: 0,
    technical: 0,
  };
  for (const p of parts) {
    out[p.key] = p.score === null ? 0 : Math.round(p.score * p.effectiveWeight) / 100;
  }
  return out;
}

/** Motivos que bloquean el veredicto automático (los demás son informativos). */
export function splitReasons(reasons: readonly ReportReviewReason[]): {
  blocking: ReportReviewReason[];
  info: ReportReviewReason[];
} {
  return {
    blocking: reasons.filter((r) => BLOCKING_REVIEW_REASONS.includes(r)),
    info: reasons.filter((r) => !BLOCKING_REVIEW_REASONS.includes(r)),
  };
}

/** El informe todavía se está armando (sondeo). */
export function isReportLive(status: ReportView['status']): boolean {
  return status === 'PENDING' || status === 'GENERATING';
}

/** Párrafos de la justificación (separados por línea en blanco). */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

// ---------------------------------------------------------------------------------------------
// Evidencia: a qué sección, pestaña e ítem lleva cada enlace
// ---------------------------------------------------------------------------------------------

export type EvidenceTarget =
  | {
      readonly section: 'behavioral' | 'defense' | 'technical';
      readonly segmentIndex: number;
      readonly startMs: number | null;
    }
  | { readonly section: 'grade'; readonly ref: Exclude<ResolvedEvidence['ref'], QuoteRef> };

type QuoteRef = Extract<
  ResolvedEvidence['ref'],
  { kind: 'behavioral_quote' | 'defense_quote' | 'technical_quote' }
>;

/** Las citas de voz (conductual, defensa o entrevista técnica). */
export function isQuoteRef(ref: ResolvedEvidence['ref']): ref is QuoteRef {
  return (
    ref.kind === 'behavioral_quote' ||
    ref.kind === 'defense_quote' ||
    ref.kind === 'technical_quote'
  );
}

export function evidenceTarget(evidence: ResolvedEvidence): EvidenceTarget {
  const { ref } = evidence;
  if (isQuoteRef(ref)) {
    return {
      section:
        ref.kind === 'behavioral_quote'
          ? 'behavioral'
          : ref.kind === 'defense_quote'
            ? 'defense'
            : 'technical',
      segmentIndex: ref.segmentIndex,
      startMs: evidence.startMs,
    };
  }
  return { section: 'grade', ref };
}

/** Sección del detalle a la que lleva cada tipo de evidencia (para el texto del enlace). */
export function evidenceSection(
  kind: ReportEvidenceKind,
): 'behavioral' | 'grade' | 'defense' | 'technical' {
  if (kind === 'behavioral_quote') return 'behavioral';
  if (kind === 'defense_quote') return 'defense';
  if (kind === 'technical_quote') return 'technical';
  return 'grade';
}

/** Ids estables (y seguros para el DOM) de los ítems de la calificación que la evidencia enlaza. */
const safe = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '_');
export const testCriterionDomId = (storyKey: string, criterionKey: string) =>
  `ev-test-${safe(storyKey)}-${safe(criterionKey)}`;
export const rubricCriterionDomId = (prefix: string, key: string) => `${prefix}-crit-${safe(key)}`;
export const qaBugDomId = (bugKey: string) => `ev-qa-${safe(bugKey)}`;

export type GradeTab = 'tests' | 'review' | 'bugs' | 'rubric' | 'writing';

export type GradeNav =
  | { readonly tab: GradeTab; readonly domId: string }
  | { readonly tab: 'review'; readonly commentId: string };

/** Pestaña e ítem de la calificación para una evidencia (null si la plantilla no la tiene). */
export function gradeNavFor(
  ref: Extract<EvidenceTarget, { section: 'grade' }>['ref'],
  template: ChallengeTemplateKey,
): GradeNav | null {
  const family: GradeFamily = gradeFamily(template);
  switch (ref.kind) {
    case 'test_criterion':
      return family === 'code'
        ? { tab: 'tests', domId: testCriterionDomId(ref.storyKey, ref.criterionKey) }
        : null;
    case 'review_comment':
      return family === 'code' || family === 'qa'
        ? { tab: 'review', commentId: ref.commentId }
        : null;
    case 'rubric_criterion':
      if (family === 'deliverable')
        return { tab: 'rubric', domId: rubricCriterionDomId('grade-rubric', ref.key) };
      if (family === 'case')
        return { tab: 'writing', domId: rubricCriterionDomId('grade-writing', ref.key) };
      return null;
    case 'qa_bug':
      return family === 'qa' ? { tab: 'bugs', domId: qaBugDomId(ref.bugKey) } : null;
  }
}

/** Origen corto de una evidencia (minuto, HU·criterio, R-n, BUG-n). */
export function evidenceSource(evidence: ResolvedEvidence, clock: (s: number) => string): string {
  const { ref } = evidence;
  switch (ref.kind) {
    case 'behavioral_quote':
    case 'defense_quote':
    case 'technical_quote':
      return evidence.startMs === null ? `#${ref.segmentIndex}` : clock(evidence.startMs / 1000);
    case 'test_criterion':
      return `${ref.storyKey} · ${ref.criterionKey}`;
    case 'review_comment':
      return '';
    case 'rubric_criterion':
      return ref.key;
    case 'qa_bug':
      return ref.bugKey;
  }
}

// ---------------------------------------------------------------------------------------------
// Ajustes manuales
// ---------------------------------------------------------------------------------------------

export type AdjustDraft =
  | { readonly target: ReportPartKey; readonly score: string; readonly revert: boolean }
  | { readonly target: 'verdict'; readonly verdict: Verdict | 'revert' };

export type AdjustError = 'score' | 'reason' | 'unchanged';

/**
 * Arma el cuerpo de POST .../adjustments con el esquema del contrato. El motivo es obligatorio
 * (10 a 1000 caracteres tras recortar) y el puntaje admite un decimal.
 */
export function buildAdjustment(
  view: Pick<ReportView, 'version' | 'parts' | 'verdict' | 'verdictAdjusted'>,
  draft: AdjustDraft,
  reason: string,
): { ok: true; body: ReportAdjustmentRequest } | { ok: false; error: AdjustError } {
  let candidate: Record<string, unknown>;
  if (draft.target === 'verdict') {
    const verdict = draft.verdict === 'revert' ? null : draft.verdict;
    if (verdict !== null && verdict === view.verdict) return { ok: false, error: 'unchanged' };
    if (verdict === null && !view.verdictAdjusted) return { ok: false, error: 'unchanged' };
    candidate = { version: view.version, target: 'verdict', verdict, reason };
  } else {
    const part = view.parts.find((p) => p.key === draft.target);
    let score: number | null;
    if (draft.revert) {
      if (!part?.adjusted) return { ok: false, error: 'unchanged' };
      score = null;
    } else {
      const raw = draft.score.trim().replace(',', '.');
      if (!/^\d{1,3}(\.\d)?$/.test(raw)) return { ok: false, error: 'score' };
      score = Number(raw);
      if (score > 100) return { ok: false, error: 'score' };
      if (part && part.score === score) return { ok: false, error: 'unchanged' };
    }
    candidate = { version: view.version, target: draft.target, score, reason };
  }
  if (reason.trim().length < 10 || reason.trim().length > 1000) {
    return { ok: false, error: 'reason' };
  }
  const parsed = reportAdjustmentRequestSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, error: draft.target === 'verdict' ? 'reason' : 'score' };
  return { ok: true, body: parsed.data };
}

export function isPartTarget(target: ReportAdjustmentTarget): target is ReportPartKey {
  return target !== 'verdict';
}

// ---------------------------------------------------------------------------------------------
// Comparador
// ---------------------------------------------------------------------------------------------

export type CompareKey = 'name' | 'score' | 'verdict' | ReportPartKey;
export type CompareDirection = 'ascending' | 'descending';

const verdictRank = (v: Verdict | null) =>
  v === null ? -1 : VERDICTS.length - VERDICTS.indexOf(v);

/** Valor de orden de una fila; null siempre va al final, sin importar la dirección. */
function sortValue(item: JobComparisonItem, key: CompareKey): string | number | null {
  if (key === 'name') return item.candidateName.toLocaleLowerCase();
  if (key === 'score') return item.score;
  if (key === 'verdict') return item.verdict === null ? null : verdictRank(item.verdict);
  return item.parts.find((p) => p.key === key)?.score ?? null;
}

export function sortComparison(
  items: readonly JobComparisonItem[],
  key: CompareKey,
  direction: CompareDirection,
): JobComparisonItem[] {
  const sign = direction === 'ascending' ? 1 : -1;
  return [...items].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va === null && vb === null) return a.candidateName.localeCompare(b.candidateName);
    if (va === null) return 1;
    if (vb === null) return -1;
    const diff = typeof va === 'string' ? va.localeCompare(String(vb)) : va - (vb as number);
    return diff === 0 ? a.candidateName.localeCompare(b.candidateName) : diff * sign;
  });
}

/** Siguiente dirección al pulsar una cabecera: texto empieza ascendente, números descendente. */
export function nextSort(
  current: { key: CompareKey; direction: CompareDirection },
  key: CompareKey,
): { key: CompareKey; direction: CompareDirection } {
  if (current.key === key) {
    return { key, direction: current.direction === 'ascending' ? 'descending' : 'ascending' };
  }
  return { key, direction: key === 'name' ? 'ascending' : 'descending' };
}

// ---------------------------------------------------------------------------------------------
// Privacidad
// ---------------------------------------------------------------------------------------------

/** Días de retención tecleados: entero dentro del rango del contrato, o null si no vale. */
export function parseRetentionDays(raw: string): number | null {
  if (!/^\d{1,4}$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  return value >= RETENTION_MIN_DAYS && value <= RETENTION_MAX_DAYS ? value : null;
}
