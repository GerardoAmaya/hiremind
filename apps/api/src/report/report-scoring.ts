import {
  BLOCKING_REVIEW_REASONS,
  clampVerdict,
  gradeSlotScore,
  REPORT_PART_SOURCES,
  reportPartKeySchema,
  reportWeights,
  technicalReportWeights,
  weightedReportScore,
  type ChallengeTemplateKey,
  type EvaluationMode,
  type GradePartSummary,
  type ReportPart,
  type ReportPartKey,
  type ReportReviewReason,
  type RoundWeights,
  type TechnicalInterviewWeights,
  type Verdict,
} from '@hiremind/shared';

/** Lo que el informe necesita de las rondas y de la calificación (ya leído de la base). */
export interface ScoreInputs {
  /** Ausente = CHALLENGE (comportamiento de siempre). */
  evaluationMode?: EvaluationMode;
  weights: RoundWeights;
  /** Pesos del modo TECHNICAL_INTERVIEW (conductual + entrevista técnica). */
  technicalWeights?: TechnicalInterviewWeights;
  /** Round TECHNICAL.score (technicalInterviewScore, 0-100). */
  technicalScore?: number | null;
  template: ChallengeTemplateKey | null;
  behavioralScore: number | null;
  defenseScore: number | null;
  /** Partes de la calificación (Grade.parts) si está READY; null si no hay calificación. */
  gradeParts: readonly Pick<GradePartSummary, 'key' | 'score'>[] | null;
}

/**
 * Partes del informe calculadas por el sistema (sin ajustes). Función pura y determinista: el
 * puntaje nunca lo decide la IA.
 */
export function computeParts(input: ScoreInputs): ReportPart[] {
  const technicalMode =
    input.evaluationMode === 'TECHNICAL_INTERVIEW' && input.technicalWeights !== undefined;
  const weights =
    technicalMode && input.technicalWeights !== undefined
      ? technicalReportWeights(input.technicalWeights)
      : reportWeights(input.weights);
  const weight = (key: ReportPartKey) => weights[key];
  const round = (
    key: 'behavioral' | 'defense' | 'technical',
    score: number | null,
  ): ReportPart => ({
    key,
    weight: weight(key),
    effectiveWeight: 0,
    computedScore: score,
    score,
    adjusted: false,
    status: score === null ? 'missing' : 'ok',
    sources: [key],
  });
  const slot = (key: 'tests' | 'review'): ReportPart => {
    const sources = input.template === null ? [] : REPORT_PART_SOURCES[input.template][key];
    const result =
      input.template === null || input.gradeParts === null
        ? { score: null, status: 'missing' as const }
        : gradeSlotScore(input.template, key, input.gradeParts);
    return {
      key,
      weight: weight(key),
      effectiveWeight: 0,
      computedScore: result.score,
      score: result.score,
      adjusted: false,
      status: result.status,
      sources: [...sources],
    };
  };
  // Modo TECHNICAL_INTERVIEW: solo la ronda conductual y la entrevista técnica (sin reto).
  if (technicalMode) {
    return withTotals([
      round('behavioral', input.behavioralScore),
      round('technical', input.technicalScore ?? null),
    ]).parts;
  }
  return withTotals([
    round('behavioral', input.behavioralScore),
    slot('tests'),
    slot('review'),
    round('defense', input.defenseScore),
  ]).parts;
}

/**
 * Conserva los ajustes manuales vigentes al recalcular (regenerar): una parte ajustada mantiene su
 * puntaje humano; el puntaje del sistema se actualiza igual.
 */
export function carryAdjustments(
  fresh: ReportPart[],
  previous: readonly ReportPart[],
): ReportPart[] {
  return withTotals(
    fresh.map((part) => {
      const old = previous.find((p) => p.key === part.key);
      return old?.adjusted === true ? { ...part, score: old.score, adjusted: true } : part;
    }),
  ).parts;
}

export interface Totals {
  parts: ReportPart[];
  computedScore: number | null;
  score: number | null;
  renormalized: boolean;
  missingParts: ReportPartKey[];
}

/** Totales del sistema (computedScore) y vigentes (score, con ajustes), con pesos efectivos. */
export function withTotals(parts: readonly ReportPart[]): Totals {
  const ordered = reportPartKeySchema.options.flatMap((key) => {
    const part = parts.find((p) => p.key === key);
    return part === undefined ? [] : [part];
  });
  const computed = weightedReportScore(
    ordered.map((p) => ({ key: p.key, weight: p.weight, score: p.computedScore })),
  );
  const current = weightedReportScore(
    ordered.map((p) => ({ key: p.key, weight: p.weight, score: p.score })),
  );
  return {
    parts: ordered.map((p) => ({ ...p, effectiveWeight: current.effectiveWeights[p.key] })),
    computedScore: computed.score,
    score: current.score,
    renormalized: current.renormalized,
    missingParts: current.missing,
  };
}

export interface VerdictState {
  aiVerdict: Verdict | null;
  verdict: Verdict | null;
  verdictAdjusted: boolean;
  verdictClamped: boolean;
  needsHumanReview: boolean;
  reviewReasons: ReportReviewReason[];
}

/**
 * Veredicto vigente y motivos de revisión. El veredicto de la IA siempre queda dentro de la banda
 * del puntaje vigente (se reajusta si un ajuste manual movió el puntaje); el humano no tiene banda.
 * Un veredicto humano cuenta como revisión: ya no pide revisión humana.
 */
export function resolveVerdict(input: {
  score: number | null;
  proposed: Verdict | null;
  clampedBefore: boolean;
  humanVerdict: Verdict | null;
  verdictAdjusted: boolean;
  reasons: readonly ReportReviewReason[];
  missingParts: readonly ReportPartKey[];
  partialGrade: boolean;
}): VerdictState {
  const reasons = new Set<ReportReviewReason>(
    input.reasons.filter(
      (r) =>
        r !== 'missing_parts' &&
        r !== 'no_score' &&
        r !== 'verdict_clamped' &&
        r !== 'partial_grade',
    ),
  );
  if (input.missingParts.length > 0) reasons.add('missing_parts');
  if (input.score === null) reasons.add('no_score');
  if (input.partialGrade) reasons.add('partial_grade');
  let aiVerdict: Verdict | null = null;
  let clamped = input.clampedBefore;
  if (input.proposed !== null && input.score !== null) {
    aiVerdict = clampVerdict(input.proposed, input.score);
    if (aiVerdict !== input.proposed) clamped = true;
  }
  if (aiVerdict === null) clamped = false;
  if (clamped) reasons.add('verdict_clamped');
  const verdict = input.verdictAdjusted ? input.humanVerdict : aiVerdict;
  const ordered = [...reasons].sort();
  return {
    aiVerdict,
    verdict,
    verdictAdjusted: input.verdictAdjusted,
    verdictClamped: clamped,
    needsHumanReview:
      !input.verdictAdjusted && ordered.some((r) => BLOCKING_REVIEW_REASONS.includes(r)),
    reviewReasons: ordered,
  };
}
