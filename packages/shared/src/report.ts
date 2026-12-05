import { z } from 'zod';
import { localeSchema } from './auth.js';
import { challengeTemplateKeySchema, type ChallengeTemplateKey } from './challenge.js';
import { GRADE_WEIGHTS, type GradePartKey, type GradePartSummary } from './grading.js';
import {
  hiringDecisionSchema,
  interviewStatusSchema,
  jobLevelSchema,
  type RoundWeights,
} from './hiring.js';
import {
  DEFAULT_EVALUATION_MODE,
  DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
  evaluationModeSchema,
  type TechnicalInterviewWeights,
} from './technical-interview-protocol.js';

const count = z.number().int().nonnegative();
const isoDate = z.iso.datetime();
const score100 = z.number().min(0).max(100);

/**
 * Contrato de F7 · Informe y cierre (ver docs/plan.md "Veredicto", "Privacidad del candidato" y F7).
 *
 * Participantes: web (reclutador y candidato), apps/api y Cloud Scheduler (retención).
 *
 * Flujo:
 * 1. Cuando la entrevista está en EVALUATING y todas sus partes terminaron (la evaluación de la
 *    defensa quedó EVALUATED o FAILED), la API crea un Report (PENDING) y encola `build-report`
 *    (Cloud Tasks como los demás jobs; idempotente, `attempt` descarta tareas viejas).
 * 2. Puntaje DETERMINISTA (nunca lo calcula la IA), con los pesos de la vacante (Job.weights,
 *    20/30/25/25 por defecto; ver `REPORT_PART_SOURCES` para el mapeo por plantilla):
 *    - behavioral = Round BEHAVIORAL.score (behavioralScore, 0-100).
 *    - tests = partes deterministas del reto (o lo más cercano a "lista de chequeo" en
 *      DELIVERABLE), promediadas con sus pesos de GRADE_WEIGHTS.
 *    - review = partes cualitativas del reto (code review o rúbrica), igual.
 *    - defense = Round DEFENSE.score (defenseScore, 0-100).
 *    Una parte sin puntaje queda `missing` y su peso se reparte entre las demás (renormalización,
 *    `renormalized: true`); si a una parte le falta alguna fuente o la calificación es parcial
 *    queda `partial`. Total con 1 decimal (`weightedReportScore`).
 * 3. Veredicto: `verdict@1` (Claude) recibe los puntajes, la banda permitida y un catálogo de
 *    evidencia de ESTA entrevista (segmentos del candidato, criterios de tests, comentarios del
 *    review, criterios de rúbrica, fallas QA) y escribe la justificación, fortalezas y
 *    preocupaciones, cada una con enlaces de evidencia. La IA solo elige la banda dentro de las
 *    permitidas por el puntaje (`VERDICT_SCORE_BANDS`, `allowedVerdicts`); fuera de banda se
 *    ajusta a la banda permitida más cercana (`clampVerdict`, `verdictClamped: true`).
 * 4. Anti-alucinación: cada enlace de evidencia debe resolver a un ítem existente de la
 *    entrevista (y la cita aparecer textual en ese segmento); los demás se descartan
 *    (`discardedEvidence`). Una fortaleza o preocupación sin evidencia válida se descarta. Si
 *    sobreviven menos de REPORT_MIN_EVIDENCE enlaces, no hay veredicto automático: `verdict: null`
 *    y `needsHumanReview: true` (`insufficient_evidence`). Si la IA falla de forma controlada
 *    (tope, cuota, salida inválida tras reintentos) el informe igual queda READY con el puntaje,
 *    `narrative: null` y `ai_unavailable`.
 * 5. Con el informe READY la entrevista pasa EVALUATING -> COMPLETED.
 * 6. Ajustes manuales (OWNER o RECRUITER): de cualquier parte o del veredicto, con motivo
 *    obligatorio y `version` (concurrencia optimista; si no coincide, 409). Cada ajuste queda en
 *    ScoreOverride (solo de agregar: quién, de cuánto a cuánto, por qué, cuándo) y en AuditLog; el
 *    total se recalcula. `score: null` / `verdict: null` vuelven al valor del sistema (también
 *    queda registrado). Nada se borra. El veredicto humano no está atado a las bandas.
 * 7. Resumen para el candidato (si la empresa activa `candidateFeedback`, por defecto apagado):
 *    `candidate-feedback@1` escribe, desde el informe, fortalezas y áreas de crecimiento cortas y
 *    amables, sin números, sin veredicto ni notas internas, con la misma disciplina de evidencia
 *    (los enlaces se verifican y nunca se le muestran al candidato).
 * 8. Retención (Cloud Scheduler diario, OIDC como el barrido de voz): por empresa, borra lo vencido
 *    según `retentionDays` (ver `RETENTION_*`): grabaciones (R2 y filas), transcripciones, CV (y su
 *    perfil extraído), snapshots de la defensa y archivos de evidencia de entregas. Conserva el
 *    informe y los puntajes, con las citas reemplazadas por REDACTED_QUOTE (informe anonimizado).
 *    Cada borrado queda en AuditLog sin PII. Idempotente y por lotes.
 * 9. "Borrar mis datos": el candidato lo pide desde su link (confirmación explícita, rate limit);
 *    se programa el mismo borrado de inmediato para su entrevista (y su CV). Si la entrevista no
 *    había terminado, pasa a CANCELLED.
 *
 * Rutas del reclutador (cookie hm_at, OWNER o RECRUITER salvo que se indique; anti-BOLA por
 * :orgId y por fila; errores { error, message } de hiring.ts):
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/report                 -> 200 reportView | 404
 * - POST /v1/orgs/:orgId/interviews/:interviewId/report/adjustments
 *        body reportAdjustmentRequest                                    -> 200 reportView
 *        409 conflict si `version` no es la vigente o el informe no está READY.
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/report/adjustments     -> 200 reportAdjustmentList
 *        (más reciente primero)
 * - POST /v1/orgs/:orgId/interviews/:interviewId/report/regenerate      -> 202 reportView
 *        Rehace la narrativa y el veredicto de la IA (conserva los ajustes). Solo READY o FAILED;
 *        si no, 409. Rate limit `reportRegenerate` (por empresa).
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/report/pdf             -> 200 application/pdf
 *        Generado en el servidor (pdfkit, sin navegador), es/en según la vacante.
 *        Content-Disposition: attachment; filename="hiremind-report-<interviewId>.pdf" (sin PII).
 *        Cache-Control: no-store. 409 si el informe no está READY. Rate limit `reportPdf`.
 * - GET  /v1/orgs/:orgId/jobs/:jobId/comparison                         -> 200 jobComparison
 *        Candidatos de la vacante con su puntaje final y veredicto (comparador del kanban).
 * - GET  /v1/orgs/:orgId/settings/privacy                               -> 200 privacySettings
 * - PUT  /v1/orgs/:orgId/settings/privacy  body privacySettings         -> 200 privacySettings
 *        (solo OWNER)
 *
 * Los pesos de la vacante ya están en el contrato de F2 (jobInput/jobPatch `weights`,
 * roundWeightsSchema: 4 enteros que suman 100, 20/30/25/25 por defecto).
 *
 * Rutas del candidato (cookie hm_cs; la entrevista sale siempre de la sesión):
 * - GET  /v1/candidate/feedback                -> 200 candidateFeedbackView
 *        `state: 'unavailable'` (y `feedback: null`) si la empresa no lo activó o el informe no
 *        está listo; `preparing` mientras se genera; `ready` con el resumen.
 * - GET  /v1/candidate/data-deletion           -> 200 dataDeletionStatus
 * - POST /v1/candidate/data-deletion  body dataDeletionRequest -> 202 dataDeletionStatus
 *        Idempotente. Rate limit `candidateDataDeletion` (por IP).
 *
 * Jobs (Cloud Tasks / Cloud Scheduler -> API, token OIDC de Google verificado en la API):
 * - POST /internal/v1/jobs/build-report                 body buildReportJob -> 204
 * - POST /internal/v1/jobs/generate-candidate-feedback  body buildReportJob -> 204
 * - POST /internal/v1/jobs/purge-interview-data         body purgeInterviewDataJob -> 204
 * - POST /internal/v1/jobs/retention-sweep              body {} -> 204 (Cloud Scheduler, diario)
 *
 * Demo local: REPORT_AI_SOURCE=fixture (prohibido en producción) arma veredictos y resúmenes
 * deterministas desde el catálogo de evidencia, sin gastar IA.
 */

// ---------------------------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------------------------

/** Enlaces de evidencia verificados mínimos para un veredicto automático. */
export const REPORT_MIN_EVIDENCE = 3;
/** Fortalezas / preocupaciones máximas por informe. */
export const REPORT_MAX_FINDINGS = 6;
/** Enlaces de evidencia máximos por fortaleza o preocupación. */
export const REPORT_MAX_EVIDENCE_PER_FINDING = 4;
/** Intentos de narrativa (el automático más las regeneraciones). */
export const REPORT_MAX_ATTEMPTS = 10;
/** Días de retención por defecto, mínimo y máximo (por empresa). */
export const DEFAULT_RETENTION_DAYS = 90;
export const RETENTION_MIN_DAYS = 7;
export const RETENTION_MAX_DAYS = 730;
/**
 * Una entrevista sin terminar (abandonada) se purga `RETENTION_ABANDONED_GRACE_DAYS` días después
 * del plazo normal, contado desde su última actualización.
 */
export const RETENTION_ABANDONED_GRACE_DAYS = 30;
/** Texto que reemplaza las citas del candidato al purgar sus datos (informe anonimizado). */
export const REDACTED_QUOTE = '[removed]';

// ---------------------------------------------------------------------------------------------
// Partes, pesos y puntaje determinista
// ---------------------------------------------------------------------------------------------

/**
 * Partes del informe: mismas claves que los pesos de la vacante. Modo CHALLENGE: behavioral, tests,
 * review y defense (roundWeightsSchema). Modo TECHNICAL_INTERVIEW: behavioral y technical
 * (technicalInterviewWeightsSchema); un informe solo trae las partes de su modo.
 */
export const reportPartKeySchema = z.enum([
  'behavioral',
  'tests',
  'review',
  'defense',
  'technical',
]);
export type ReportPartKey = z.infer<typeof reportPartKeySchema>;

/**
 * Qué partes de la calificación (F5) alimentan `tests` y `review` según la plantilla. Dentro de
 * cada parte del informe, las fuentes se promedian con sus pesos de GRADE_WEIGHTS.
 * - API / FULLSTACK: tests = tests ocultos + señales estáticas; review = code review.
 * - QA: tests = fallas detectadas; review = code review de sus tests + BUGS.md.
 * - PRODUCT: tests = puntos clave cubiertos; review = rúbrica.
 * - HR: tests = puntos clave + trampas detectadas; review = rúbrica.
 * - ACCOUNTING / AUDIT: tests = clave oculta + método en el Excel; review = redacción.
 */
export const REPORT_PART_SOURCES: Readonly<
  Record<ChallengeTemplateKey, Readonly<{ tests: GradePartKey[]; review: GradePartKey[] }>>
> = {
  API: { tests: ['tests', 'static'], review: ['review'] },
  FULLSTACK: { tests: ['tests', 'static'], review: ['review'] },
  QA: { tests: ['qaBugs'], review: ['review', 'bugReport'] },
  PRODUCT: { tests: ['insights'], review: ['rubric'] },
  HR: { tests: ['insights', 'traps'], review: ['rubric'] },
  ACCOUNTING: { tests: ['caseKey', 'caseEvidence'], review: ['caseWriting'] },
  AUDIT: { tests: ['caseKey', 'caseEvidence'], review: ['caseWriting'] },
};

/** ok = todas sus fuentes con puntaje; partial = falta alguna fuente; missing = sin puntaje. */
export const reportPartStatusSchema = z.enum(['ok', 'partial', 'missing']);
export type ReportPartStatus = z.infer<typeof reportPartStatusSchema>;

/**
 * Puntaje de una parte del informe desde las partes de la calificación: promedio ponderado (pesos
 * de GRADE_WEIGHTS de la plantilla) de las fuentes con puntaje. 1 decimal.
 */
export function gradeSlotScore(
  template: ChallengeTemplateKey,
  slot: 'tests' | 'review',
  parts: readonly Pick<GradePartSummary, 'key' | 'score'>[],
): { score: number | null; status: ReportPartStatus } {
  const sources = REPORT_PART_SOURCES[template][slot];
  const weights = GRADE_WEIGHTS[template];
  let weight = 0;
  let total = 0;
  let found = 0;
  for (const key of sources) {
    const part = parts.find((p) => p.key === key);
    const w = weights[key] ?? 0;
    if (part?.score === null || part?.score === undefined || w <= 0) continue;
    found += 1;
    weight += w;
    total += w * part.score;
  }
  if (weight === 0) return { score: null, status: 'missing' };
  return {
    score: Math.round((total / weight) * 10) / 10,
    status: found === sources.length ? 'ok' : 'partial',
  };
}

/**
 * Total del informe: promedio ponderado (pesos de la vacante) de las partes con puntaje. Las
 * partes sin puntaje no cuentan y su peso se reparte entre las demás (`renormalized`). null si
 * ninguna parte con peso > 0 tiene puntaje. 1 decimal. También devuelve el peso efectivo (%) de
 * cada parte después de renormalizar.
 */
export function weightedReportScore(
  parts: readonly { key: ReportPartKey; weight: number; score: number | null }[],
): {
  score: number | null;
  renormalized: boolean;
  missing: ReportPartKey[];
  effectiveWeights: Record<ReportPartKey, number>;
} {
  const effectiveWeights: Record<ReportPartKey, number> = {
    behavioral: 0,
    tests: 0,
    review: 0,
    defense: 0,
    technical: 0,
  };
  const missing = parts.filter((p) => p.weight > 0 && p.score === null).map((p) => p.key);
  const scored = parts.filter((p) => p.weight > 0 && p.score !== null);
  const weight = scored.reduce((sum, p) => sum + p.weight, 0);
  if (weight === 0)
    return { score: null, renormalized: missing.length > 0, missing, effectiveWeights };
  for (const p of scored) effectiveWeights[p.key] = Math.round((p.weight / weight) * 1000) / 10;
  const total = scored.reduce((sum, p) => sum + p.weight * (p.score ?? 0), 0) / weight;
  return {
    score: Math.round(total * 10) / 10,
    renormalized: missing.length > 0,
    missing,
    effectiveWeights,
  };
}

/** Pesos de la vacante en el orden de las partes del informe. */
export function reportWeights(weights: RoundWeights): Record<ReportPartKey, number> {
  return {
    behavioral: weights.behavioral,
    tests: weights.tests,
    review: weights.review,
    defense: weights.defense,
    technical: 0,
  };
}

/** Pesos del modo TECHNICAL_INTERVIEW en el orden de las partes del informe. */
export function technicalReportWeights(
  weights: TechnicalInterviewWeights,
): Record<ReportPartKey, number> {
  return {
    behavioral: weights.behavioral,
    tests: 0,
    review: 0,
    defense: 0,
    technical: weights.technical,
  };
}

// ---------------------------------------------------------------------------------------------
// Veredicto y bandas
// ---------------------------------------------------------------------------------------------

/** De mejor a peor (el orden importa para `clampVerdict`). */
export const verdictSchema = z.enum(['STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE']);
export type Verdict = z.infer<typeof verdictSchema>;

/**
 * Bandas de puntaje en las que la IA puede elegir cada veredicto (min inclusivo, max exclusivo;
 * 100 cuenta dentro de max 100). Se solapan a propósito para que la narrativa pese en las zonas
 * grises, pero nunca contradicen al puntaje:
 * - STRONG_HIRE solo con 75 o más (nunca por debajo de 70).
 * - HIRE con 60 o más.
 * - NO_HIRE por debajo de 70.
 * - STRONG_NO_HIRE por debajo de 45.
 * Resultado: <45 NO_HIRE o STRONG_NO_HIRE; 45-60 NO_HIRE; 60-70 HIRE o NO_HIRE; 70-75 HIRE;
 * 75+ HIRE o STRONG_HIRE.
 */
export const VERDICT_SCORE_BANDS: Readonly<Record<Verdict, { min: number; max: number }>> = {
  STRONG_HIRE: { min: 75, max: 100 },
  HIRE: { min: 60, max: 100 },
  NO_HIRE: { min: 0, max: 70 },
  STRONG_NO_HIRE: { min: 0, max: 45 },
};

function inBand(verdict: Verdict, score: number): boolean {
  const band = VERDICT_SCORE_BANDS[verdict];
  return score >= band.min && (score < band.max || (band.max === 100 && score <= 100));
}

/** Veredictos que la IA puede elegir con ese puntaje (de mejor a peor). */
export function allowedVerdicts(score: number): Verdict[] {
  return verdictSchema.options.filter((v) => inBand(v, score));
}

/** Si el veredicto no está permitido para el puntaje, el permitido más cercano en el orden. */
export function clampVerdict(verdict: Verdict, score: number): Verdict {
  const allowed = allowedVerdicts(score);
  if (allowed.includes(verdict)) return verdict;
  const order = verdictSchema.options;
  const index = order.indexOf(verdict);
  let best: Verdict = allowed[0] ?? 'NO_HIRE';
  let distance = Number.POSITIVE_INFINITY;
  for (const candidate of allowed) {
    const d = Math.abs(order.indexOf(candidate) - index);
    if (d < distance) {
      best = candidate;
      distance = d;
    }
  }
  return best;
}

/** Banda "central" para un puntaje (la usa el modo fixture y se le sugiere a la IA). */
export function suggestedVerdict(score: number): Verdict {
  if (score >= 80) return 'STRONG_HIRE';
  if (score >= 65) return 'HIRE';
  if (score >= 40) return 'NO_HIRE';
  return 'STRONG_NO_HIRE';
}

// ---------------------------------------------------------------------------------------------
// Evidencia (enlaces a ítems concretos de la entrevista)
// ---------------------------------------------------------------------------------------------

const quote = z.string().min(3).max(400);

/**
 * Enlace de evidencia que propone la IA. Se verifica contra la entrevista:
 * - behavioral_quote / defense_quote: `segmentIndex` es un segmento del CANDIDATO de esa ronda
 *   (índice en la transcripción ordenada que se le pasó) y la cita aparece textual en él.
 * - test_criterion: el criterio existe en el resultado de los tests (o un test con ese criterio).
 * - review_comment: id de un CodeReviewComment verificado del intento vigente.
 * - rubric_criterion: clave R-n de la rúbrica calificada (PRODUCT, HR, redacción de CASE).
 * - qa_bug: clave BUG-n de una falla sembrada del reto QA.
 */
export const reportEvidenceRefSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('behavioral_quote'),
    segmentIndex: z.number().int().nonnegative(),
    quote,
  }),
  z.object({
    kind: z.literal('defense_quote'),
    segmentIndex: z.number().int().nonnegative(),
    quote,
  }),
  // Modo TECHNICAL_INTERVIEW: cita de la entrevista técnica por voz.
  z.object({
    kind: z.literal('technical_quote'),
    segmentIndex: z.number().int().nonnegative(),
    quote,
  }),
  z.object({
    kind: z.literal('test_criterion'),
    storyKey: z.string().min(1).max(40),
    criterionKey: z.string().min(1).max(40),
  }),
  z.object({ kind: z.literal('review_comment'), commentId: z.uuid() }),
  z.object({ kind: z.literal('rubric_criterion'), key: z.string().regex(/^R-\d$/) }),
  z.object({ kind: z.literal('qa_bug'), bugKey: z.string().regex(/^BUG-\d{1,2}$/) }),
]);
export type ReportEvidenceRef = z.infer<typeof reportEvidenceRefSchema>;
export type ReportEvidenceKind = ReportEvidenceRef['kind'];

/**
 * Evidencia verificada tal como se guarda y se muestra: el enlace (con la cita tal cual, o
 * REDACTED_QUOTE tras la purga) más una etiqueta legible, un extracto del ítem (null si se
 * purgó) y el inicio del segmento en ms de la ronda (solo citas).
 */
export const resolvedEvidenceSchema = z.object({
  ref: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('behavioral_quote'),
      segmentIndex: count,
      quote: z.string(),
    }),
    z.object({ kind: z.literal('defense_quote'), segmentIndex: count, quote: z.string() }),
    z.object({ kind: z.literal('technical_quote'), segmentIndex: count, quote: z.string() }),
    z.object({ kind: z.literal('test_criterion'), storyKey: z.string(), criterionKey: z.string() }),
    z.object({ kind: z.literal('review_comment'), commentId: z.uuid() }),
    z.object({ kind: z.literal('rubric_criterion'), key: z.string() }),
    z.object({ kind: z.literal('qa_bug'), bugKey: z.string() }),
  ]),
  label: z.string().max(300),
  excerpt: z.string().max(600).nullable(),
  startMs: count.nullable(),
});
export type ResolvedEvidence = z.infer<typeof resolvedEvidenceSchema>;

// ---------------------------------------------------------------------------------------------
// Salidas de la IA: verdict@1 y candidate-feedback@1
// ---------------------------------------------------------------------------------------------

const findingOutput = z.object({
  title: z.string().min(3).max(160),
  detail: z.string().min(10).max(800),
  evidence: z.array(reportEvidenceRefSchema).min(1).max(REPORT_MAX_EVIDENCE_PER_FINDING),
});

export const verdictOutputSchema = z.object({
  verdict: verdictSchema,
  /** Unos pocos párrafos (separados por línea en blanco) para el reclutador. */
  justification: z.string().min(100).max(5000),
  strengths: z.array(findingOutput).max(REPORT_MAX_FINDINGS),
  concerns: z.array(findingOutput).max(REPORT_MAX_FINDINGS),
});
export type VerdictOutput = z.infer<typeof verdictOutputSchema>;

const feedbackItemOutput = z.object({
  text: z.string().min(10).max(400),
  /** Enlaces al catálogo de evidencia (se verifican; el candidato nunca los ve). */
  evidence: z.array(reportEvidenceRefSchema).min(1).max(3),
});

export const candidateFeedbackOutputSchema = z.object({
  strengths: z.array(feedbackItemOutput).min(1).max(4),
  growthAreas: z.array(feedbackItemOutput).min(1).max(4),
  closing: z.string().min(10).max(600),
});
export type CandidateFeedbackOutput = z.infer<typeof candidateFeedbackOutputSchema>;

// ---------------------------------------------------------------------------------------------
// Vista del reclutador (GET .../report)
// ---------------------------------------------------------------------------------------------

/** PENDING (creado) -> GENERATING -> READY | FAILED; regenerar vuelve a PENDING (attempt + 1). */
export const reportStatusSchema = z.enum(['PENDING', 'GENERATING', 'READY', 'FAILED']);
export type ReportStatus = z.infer<typeof reportStatusSchema>;

export const reportReviewReasonSchema = z.enum([
  'insufficient_evidence', // menos de REPORT_MIN_EVIDENCE enlaces verificados: sin veredicto automático
  'missing_parts', // alguna parte sin puntaje (pesos renormalizados)
  'ai_unavailable', // la IA falló de forma controlada: sin narrativa ni veredicto automático
  'no_score', // ninguna parte tiene puntaje
  'verdict_clamped', // la IA eligió una banda fuera de lo permitido y se ajustó (informativo)
  'partial_grade', // la calificación del reto fue parcial (informativo)
]);
export type ReportReviewReason = z.infer<typeof reportReviewReasonSchema>;

/** Motivos que obligan a revisión humana (los demás son informativos). */
export const BLOCKING_REVIEW_REASONS: readonly ReportReviewReason[] = [
  'insufficient_evidence',
  'missing_parts',
  'ai_unavailable',
  'no_score',
];

export const reportPartSchema = z.object({
  key: reportPartKeySchema,
  /** Peso de la vacante (%). */
  weight: z.number().int().min(0).max(100),
  /** Peso real tras renormalizar (%, 1 decimal); 0 si la parte no cuenta. */
  effectiveWeight: z.number().min(0).max(100),
  /** Puntaje del sistema (0-100); null si falta. */
  computedScore: score100.nullable(),
  /** Puntaje vigente (con el ajuste manual, si hay). */
  score: score100.nullable(),
  adjusted: z.boolean(),
  status: reportPartStatusSchema,
  /** Fuentes: tipo de ronda (behavioral, defense) o partes de la calificación. */
  sources: z.array(z.string()),
});
export type ReportPart = z.infer<typeof reportPartSchema>;

export const reportFindingSchema = z.object({
  title: z.string(),
  detail: z.string(),
  evidence: z.array(resolvedEvidenceSchema).min(1),
});
export type ReportFinding = z.infer<typeof reportFindingSchema>;

export const reportNarrativeSchema = z.object({
  justification: z.string(),
  strengths: z.array(reportFindingSchema),
  concerns: z.array(reportFindingSchema),
});
export type ReportNarrative = z.infer<typeof reportNarrativeSchema>;

/** Resumen para el candidato tal como lo ve (sin números, veredicto ni notas internas). */
export const candidateFeedbackContentSchema = z.object({
  language: localeSchema,
  strengths: z.array(z.string()),
  growthAreas: z.array(z.string()),
  closing: z.string(),
  generatedAt: isoDate,
});
export type CandidateFeedbackContent = z.infer<typeof candidateFeedbackContentSchema>;

export const reportViewSchema = z.object({
  id: z.uuid(),
  interviewId: z.uuid(),
  status: reportStatusSchema,
  /** Versión para la concurrencia optimista de los ajustes. */
  version: z.number().int().positive(),
  attempt: z.number().int().positive(),
  language: localeSchema,
  template: challengeTemplateKeySchema.nullable(),
  /** Modo de evaluación de la vacante: decide qué partes trae el informe. */
  evaluationMode: evaluationModeSchema.default(DEFAULT_EVALUATION_MODE),
  candidate: z.object({ id: z.uuid(), name: z.string() }),
  job: z.object({ id: z.uuid(), title: z.string(), level: jobLevelSchema }),
  parts: z.array(reportPartSchema),
  /** Total del sistema (sin ajustes) y total vigente (con ajustes). 0-100, 1 decimal. */
  computedScore: score100.nullable(),
  score: score100.nullable(),
  renormalized: z.boolean(),
  missingParts: z.array(reportPartKeySchema),
  /** Veredictos que la IA podía elegir con el puntaje vigente. */
  allowedVerdicts: z.array(verdictSchema),
  /** Veredicto de la IA (ya dentro de banda); null sin veredicto automático. */
  aiVerdict: verdictSchema.nullable(),
  /** Veredicto vigente (ajuste humano o el de la IA). */
  verdict: verdictSchema.nullable(),
  verdictAdjusted: z.boolean(),
  verdictClamped: z.boolean(),
  needsHumanReview: z.boolean(),
  reviewReasons: z.array(reportReviewReasonSchema),
  narrative: reportNarrativeSchema.nullable(),
  /** Código controlado si la narrativa falló (budget_exceeded, quota_exceeded, invalid_output...). */
  narrativeError: z.string().nullable(),
  promptRef: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  aiCallIds: z.array(z.uuid()),
  /** Enlaces de evidencia descartados por no resolver a un ítem de la entrevista. */
  discardedEvidence: count,
  candidateFeedback: z.object({
    /** La empresa tiene activado el resumen para el candidato. */
    enabled: z.boolean(),
    status: z.enum(['none', 'pending', 'ready', 'failed']),
    generatedAt: isoDate.nullable(),
    /** Vista previa de lo que ve el candidato (null hasta que esté listo). */
    content: candidateFeedbackContentSchema.nullable(),
  }),
  adjustments: count,
  /** Los datos del candidato (grabaciones, transcripciones, CV...) ya se borraron. */
  dataPurgedAt: isoDate.nullable(),
  generatedAt: isoDate.nullable(),
  updatedAt: isoDate,
});
export type ReportView = z.infer<typeof reportViewSchema>;

// ---------------------------------------------------------------------------------------------
// Ajustes manuales
// ---------------------------------------------------------------------------------------------

export const reportAdjustmentTargetSchema = z.enum([...reportPartKeySchema.options, 'verdict']);
export type ReportAdjustmentTarget = z.infer<typeof reportAdjustmentTargetSchema>;

export const reportAdjustmentRequestSchema = z
  .strictObject({
    /** `version` del reportView que el reclutador tenía en pantalla. */
    version: z.number().int().positive(),
    target: reportAdjustmentTargetSchema,
    /** Partes: nuevo puntaje 0-100 (hasta 1 decimal) o null para volver al del sistema. */
    score: z
      .number()
      .min(0)
      .max(100)
      .refine((v) => Math.round(v * 10) === v * 10, { error: 'at most one decimal' })
      .nullable()
      .optional(),
    /** Veredicto: nuevo veredicto o null para volver al de la IA. */
    verdict: verdictSchema.nullable().optional(),
    reason: z.string().trim().min(10).max(1000),
  })
  .refine(
    (r) =>
      r.target === 'verdict'
        ? r.verdict !== undefined && r.score === undefined
        : r.score !== undefined && r.verdict === undefined,
    { error: 'send score for a part or verdict for the verdict' },
  );
export type ReportAdjustmentRequest = z.infer<typeof reportAdjustmentRequestSchema>;

export const reportAdjustmentSchema = z.object({
  id: z.uuid(),
  target: reportAdjustmentTargetSchema,
  fromScore: score100.nullable(),
  toScore: score100.nullable(),
  fromVerdict: verdictSchema.nullable(),
  toVerdict: verdictSchema.nullable(),
  reason: z.string(),
  /** null si el usuario ya no existe. */
  actor: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Versión del informe que dejó este ajuste. */
  reportVersion: z.number().int().positive(),
  createdAt: isoDate,
});
export type ReportAdjustment = z.infer<typeof reportAdjustmentSchema>;
export const reportAdjustmentListSchema = z.object({ items: z.array(reportAdjustmentSchema) });
export type ReportAdjustmentList = z.infer<typeof reportAdjustmentListSchema>;

// ---------------------------------------------------------------------------------------------
// Comparador (kanban)
// ---------------------------------------------------------------------------------------------

export const jobComparisonItemSchema = z.object({
  interviewId: z.uuid(),
  candidateId: z.uuid(),
  candidateName: z.string(),
  interviewStatus: interviewStatusSchema,
  /** Decisión de contratación vigente (sin el motivo interno). */
  decision: hiringDecisionSchema.default('PENDING'),
  reportStatus: reportStatusSchema.nullable(),
  score: score100.nullable(),
  verdict: verdictSchema.nullable(),
  needsHumanReview: z.boolean(),
  parts: z.array(z.object({ key: reportPartKeySchema, score: score100.nullable() })),
  updatedAt: isoDate,
});
export type JobComparisonItem = z.infer<typeof jobComparisonItemSchema>;

export const jobComparisonSchema = z.object({
  jobId: z.uuid(),
  weights: z.object({
    behavioral: z.number(),
    tests: z.number(),
    review: z.number(),
    defense: z.number(),
  }),
  /** Modo de evaluación de la vacante y sus pesos (conductual + técnica) si es TECHNICAL_INTERVIEW. */
  evaluationMode: evaluationModeSchema.default(DEFAULT_EVALUATION_MODE),
  technicalWeights: z
    .object({ behavioral: z.number(), technical: z.number() })
    .default(DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS),
  /** Ordenado por puntaje (desc, sin puntaje al final). Máximo 200. */
  items: z.array(jobComparisonItemSchema).max(200),
});
export type JobComparison = z.infer<typeof jobComparisonSchema>;

// ---------------------------------------------------------------------------------------------
// Ajustes de privacidad de la empresa
// ---------------------------------------------------------------------------------------------

export const privacySettingsSchema = z.strictObject({
  /** Días tras el cierre de la entrevista en que se borran grabaciones, transcripciones y CV. */
  retentionDays: z.number().int().min(RETENTION_MIN_DAYS).max(RETENTION_MAX_DAYS),
  /** El candidato ve un resumen amable (sin números ni veredicto) desde su link. */
  candidateFeedback: z.boolean(),
});
export type PrivacySettings = z.infer<typeof privacySettingsSchema>;

// ---------------------------------------------------------------------------------------------
// Candidato: resumen y "borrar mis datos"
// ---------------------------------------------------------------------------------------------

export const candidateFeedbackStateSchema = z.enum(['unavailable', 'preparing', 'ready']);
export type CandidateFeedbackState = z.infer<typeof candidateFeedbackStateSchema>;

export const candidateFeedbackViewSchema = z.object({
  state: candidateFeedbackStateSchema,
  feedback: candidateFeedbackContentSchema.nullable(),
});
export type CandidateFeedbackView = z.infer<typeof candidateFeedbackViewSchema>;

/** Confirmación explícita: la web pide escribir la palabra. */
export const DATA_DELETION_CONFIRMATION = 'DELETE';
export const dataDeletionRequestSchema = z.strictObject({
  confirm: z.literal(DATA_DELETION_CONFIRMATION),
});
export type DataDeletionRequest = z.infer<typeof dataDeletionRequestSchema>;

export const dataDeletionStatusSchema = z.object({
  /** none = no se pidió; scheduled = programado; completed = ya se borró. */
  state: z.enum(['none', 'scheduled', 'completed']),
  requestedAt: isoDate.nullable(),
  completedAt: isoDate.nullable(),
});
export type DataDeletionStatus = z.infer<typeof dataDeletionStatusSchema>;

// ---------------------------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------------------------

export const buildReportJobSchema = z.strictObject({
  organizationId: z.uuid(),
  reportId: z.uuid(),
  /** Intento vigente del informe: una tarea de un intento anterior no hace nada. */
  attempt: z.number().int().positive(),
});
export type BuildReportJob = z.infer<typeof buildReportJobSchema>;

export const purgeReasonSchema = z.enum(['retention', 'candidate_request']);
export type PurgeReason = z.infer<typeof purgeReasonSchema>;

export const purgeInterviewDataJobSchema = z.strictObject({
  organizationId: z.uuid(),
  interviewId: z.uuid(),
  reason: purgeReasonSchema,
});
export type PurgeInterviewDataJob = z.infer<typeof purgeInterviewDataJobSchema>;
