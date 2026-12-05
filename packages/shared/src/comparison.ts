import { z } from 'zod';
import { hiringDecisionSchema, interviewStatusSchema, jobLevelSchema } from './hiring.js';
import { reportPartSchema, resolvedEvidenceSchema, verdictSchema } from './report.js';

const isoDate = z.iso.datetime();
const score100 = z.number().min(0).max(100);
const index = z.number().int().nonnegative();

/**
 * Comparar candidatos lado a lado (por vacante).
 *
 * Participantes: web (reclutador) y apps/api. Solo lee lo que el informe ya calculó (F7): NUNCA
 * llama a la IA ni recalcula el puntaje. Las partes se copian tal cual las guarda el informe
 * (`reportPartSchema`), así una parte nueva del informe aparece sin tocar este contrato.
 *
 * Ruta (cookie hm_at, OWNER o RECRUITER; anti-BOLA por :orgId y por fila, otra empresa -> 404):
 * - GET /v1/orgs/:orgId/jobs/:jobId/compare -> 200 jobCandidateComparison | 404
 *
 * Solo entran las entrevistas con informe READY. Orden: puntaje vigente desc (sin puntaje al
 * final), luego nombre. Máximo COMPARE_MAX_ITEMS.
 *
 * Fortalezas y riesgos: los primeros COMPARE_TOP_FINDINGS hallazgos de la narrativa (en el orden
 * del informe), cada uno con hasta COMPARE_EVIDENCE_PER_FINDING evidencias verificadas. `index`
 * es la posición del hallazgo en el informe y `evidenceIndex` la de la evidencia dentro del
 * hallazgo: la web enlaza al informe completo con `?ev=<s|c>.<index>.<evidenceIndex>`.
 */

/** Candidatos que se pueden comparar a la vez en la matriz. */
export const COMPARE_MIN_SELECTED = 2;
export const COMPARE_MAX_SELECTED = 4;
/** Hallazgos por lado (fortalezas / riesgos) y evidencias por hallazgo en la comparación. */
export const COMPARE_TOP_FINDINGS = 3;
export const COMPARE_EVIDENCE_PER_FINDING = 2;
/** Entrevistas con informe por vacante que devuelve la ruta. */
export const COMPARE_MAX_ITEMS = 200;

export const compareEvidenceSchema = z.object({
  evidenceIndex: index,
  evidence: resolvedEvidenceSchema,
});
export type CompareEvidence = z.infer<typeof compareEvidenceSchema>;

export const compareFindingSchema = z.object({
  /** Posición del hallazgo en la narrativa del informe (S1 = 0). */
  index,
  title: z.string(),
  evidence: z.array(compareEvidenceSchema).max(COMPARE_EVIDENCE_PER_FINDING),
});
export type CompareFinding = z.infer<typeof compareFindingSchema>;

export const jobCandidateCompareItemSchema = z.object({
  interviewId: z.uuid(),
  candidateId: z.uuid(),
  candidateName: z.string(),
  interviewStatus: interviewStatusSchema,
  /** Decisión de contratación vigente (sin el motivo interno: la comparación no lo muestra). */
  decision: hiringDecisionSchema.default('PENDING'),
  decidedAt: isoDate.nullable().default(null),
  /** Total vigente (con ajustes) y del sistema. 0-100, 1 decimal. */
  score: score100.nullable(),
  computedScore: score100.nullable(),
  verdict: verdictSchema.nullable(),
  verdictAdjusted: z.boolean(),
  needsHumanReview: z.boolean(),
  renormalized: z.boolean(),
  /** Partes del informe tal cual (mismos pesos y estados que el informe completo). */
  parts: z.array(reportPartSchema),
  strengths: z.array(compareFindingSchema).max(COMPARE_TOP_FINDINGS),
  concerns: z.array(compareFindingSchema).max(COMPARE_TOP_FINDINGS),
  /** Total de hallazgos de la narrativa (para "+2 más"). */
  strengthCount: index,
  concernCount: index,
  /** El informe no tiene narrativa (IA no disponible): sin fortalezas ni riesgos. */
  narrativeMissing: z.boolean(),
  /** Los datos del candidato se purgaron (citas reemplazadas). */
  dataPurged: z.boolean(),
  generatedAt: isoDate.nullable(),
});
export type JobCandidateCompareItem = z.infer<typeof jobCandidateCompareItemSchema>;

export const jobCandidateComparisonSchema = z.object({
  job: z.object({ id: z.uuid(), title: z.string(), level: jobLevelSchema }),
  items: z.array(jobCandidateCompareItemSchema).max(COMPARE_MAX_ITEMS),
});
export type JobCandidateComparison = z.infer<typeof jobCandidateComparisonSchema>;
