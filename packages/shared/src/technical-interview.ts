import { z } from 'zod';
import { localeSchema } from './auth.js';
import {
  evidenceSchema,
  personaPublicSchema,
  roundStatusSchema,
  transcriptSegmentSchema,
  voiceEndReasonSchema,
} from './behavioral.js';
import { jobLevelSchema } from './hiring.js';
import { jobCategorySchema } from './roles.js';
import {
  DEFAULT_TECHNICAL_INTERVIEW_QUESTIONS,
  TECHNICAL_EXPECTED_POINTS_MAX,
  TECHNICAL_INTERVIEW_MAX_QUESTIONS,
  TECHNICAL_INTERVIEW_MIN_QUESTIONS,
  TECHNICAL_QUESTION_TEXT_MAX,
  TECHNICAL_QUESTION_TEXT_MIN,
  technicalInterviewQuestionInputSchema,
  technicalInterviewQuestionSchema,
  technicalQuestionIdSchema,
} from './technical-interview-protocol.js';
import { languageSchema } from './voice-protocol.js';

const count = z.number().int().nonnegative();
const isoDate = z.iso.datetime();

/**
 * Contrato del modo de evaluación TECHNICAL_INTERVIEW (entrevista técnica por voz).
 *
 * Una vacante elige su modo (`Job.evaluationMode`, para las 6 categorías):
 * - CHALLENGE (por defecto): reto -> calificación -> defensa. Nada de este archivo aplica.
 * - TECHNICAL_INTERVIEW: tras la ronda conductual (Lucía), el entrevistador técnico (la persona de
 *   la defensa, `defensePersonaId`, p. ej. Jason) hace por voz las preguntas de la vacante. Sin
 *   reto, sin calificación y sin defensa. Las preguntas cortas de la ronda conductual se fuerzan a
 *   0 (`technicalQuestions`), porque serían redundantes.
 *
 * Preguntas (comparabilidad): las MISMAS para todo candidato de la vacante, entre 5 y 8 (6 por
 * defecto), en el orden que fija el reclutador. Cada una lleva una nota opcional de "qué cubre una
 * buena respuesta" (`expectedPoints`), que la IA puede sugerir y que se usa para calificar (nunca
 * llega al entrevistador de voz). El reclutador las genera con IA y las edita (texto, orden,
 * borrar, agregar, regenerar una sola) o las escribe a mano. En cuanto algún candidato empieza su
 * entrevista (BEHAVIORAL o después), el modo y las preguntas quedan bloqueados (409).
 *
 * Flujo de la entrevista:
 * 1. INVITED -> CONSENTED -> BEHAVIORAL (igual que siempre).
 * 2. Con la ronda conductual cerrada, el candidato pide el ticket de la ronda TECHNICAL. Al crear
 *    la ronda, la API congela las preguntas de la vacante en `TechnicalQuestionSet` (ids t1..tn):
 *    es lo que se pregunta y se califica aunque la vacante cambie después.
 * 3. Canje (misma ruta interna de F3): BEHAVIORAL -> TECHNICAL, ronda PENDING -> IN_PROGRESS, y el
 *    prompt `technical-interviewer@1` con las preguntas (sin `expectedPoints`). Unos
 *    TECHNICAL_TARGET_MINUTES minutos, tope duro TECHNICAL_MAX_SECONDS, hasta
 *    TECHNICAL_MAX_RECONNECTS reconexiones; grabación, transcripción, subtítulos, latencias y
 *    barrido de sesiones colgadas iguales que en F3. Reglas: las preguntas en orden, una a la vez,
 *    como máximo UNA repregunta por pregunta y solo si la respuesta fue superficial o incompleta;
 *    nunca dice si una respuesta es correcta ni da pistas.
 * 4. Al cerrarse la ronda la entrevista pasa TECHNICAL -> EVALUATING y se encola
 *    `evaluate-technical-round`: `technical-eval@1` califica cada pregunta de 0 a 4 con su
 *    justificación y citas textuales del candidato (índice de segmento). La API verifica cada cita
 *    contra la transcripción, descarta las que no aparecen, les agrega el `startMs` del segmento y
 *    una pregunta sin evidencia válida queda sin puntaje. Se guarda como la Evaluation de la ronda
 *    TECHNICAL (con la versión del prompt) y la ronda queda EVALUATED con `technicalInterviewScore`.
 * 5. Informe (F7): partes `behavioral` y `technical` con `Job.technicalInterviewWeights` (30/70 por
 *    defecto); veredicto y evidencia como siempre (citas `technical_quote`).
 *
 * Rutas del reclutador (cookie hm_at, OWNER o RECRUITER; anti-BOLA por :orgId y por fila):
 * - POST /v1/orgs/:orgId/jobs/technical-questions/generate
 *        body technicalQuestionsGenerateRequest   -> 200 technicalQuestionsGenerateResponse
 * - POST /v1/orgs/:orgId/jobs/technical-questions/regenerate
 *        body technicalQuestionRegenerateRequest  -> 200 technicalQuestionRegenerateResponse
 *        Ambas con IA: rate limit `technicalQuestions` (por empresa), cuota diaria de IA de la
 *        empresa (429 quota_exceeded), AiCall registrada; 503 ai_unavailable si la IA falla.
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/technical           -> 200 technicalRoundDetail | 404
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/technical/recording -> 200 signedUrl (5 min) | 404
 *
 * Rutas del candidato (cookie hm_cs, prefijo /v1). Nunca exponen las preguntas ni la nota:
 * - GET  /v1/candidate/technical-interview        -> 200 technicalInterviewCandidateStatus
 * - POST /v1/candidate/rounds/technical/ticket    -> 200 voiceTicketResponse (behavioral.ts)
 *     409 conflict si la vacante no es TECHNICAL_INTERVIEW, la ronda conductual no cerró, la ronda
 *     técnica ya cerró o no quedan reconexiones. 429 quota_exceeded con los minutos de voz del día
 *     agotados (compartidos con las demás rondas). Rate limit `voiceTicket`.
 *
 * Rutas internas:
 * - POST /internal/v1/voice/redeem y /internal/v1/voice/sessions/:id/complete (F3, firma HMAC).
 * - POST /internal/v1/jobs/evaluate-technical-round  body evaluateRoundJob (behavioral.ts) -> 204
 *
 * Demo local: TECHNICAL_AI_SOURCE=fixture (prohibido en producción) genera preguntas y
 * evaluaciones deterministas sin gastar IA.
 */

// ---------------------------------------------------------------------------------------------
// Generación de preguntas con IA (asistente de vacante)
// ---------------------------------------------------------------------------------------------

/** Contexto de la vacante para generar preguntas (la vacante puede no existir todavía). */
export const technicalQuestionContextSchema = z.strictObject({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().min(20).max(8000),
  level: jobLevelSchema,
  stack: z.array(z.string().trim().min(1).max(40)).min(1).max(15),
  category: jobCategorySchema,
  language: localeSchema,
});
export type TechnicalQuestionContext = z.infer<typeof technicalQuestionContextSchema>;

export const technicalQuestionsGenerateRequestSchema = z.strictObject({
  job: technicalQuestionContextSchema,
  count: z
    .number()
    .int()
    .min(TECHNICAL_INTERVIEW_MIN_QUESTIONS)
    .max(TECHNICAL_INTERVIEW_MAX_QUESTIONS)
    .default(DEFAULT_TECHNICAL_INTERVIEW_QUESTIONS),
});
export type TechnicalQuestionsGenerateRequest = z.input<
  typeof technicalQuestionsGenerateRequestSchema
>;

export const technicalQuestionRegenerateRequestSchema = z
  .strictObject({
    job: technicalQuestionContextSchema,
    /** Lista actual del editor: la nueva pregunta no repite ninguna de las demás. */
    questions: z
      .array(technicalInterviewQuestionInputSchema)
      .min(1)
      .max(TECHNICAL_INTERVIEW_MAX_QUESTIONS),
    /** Posición (0..7) de la pregunta a reemplazar. */
    index: z
      .number()
      .int()
      .min(0)
      .max(TECHNICAL_INTERVIEW_MAX_QUESTIONS - 1),
  })
  .refine((v) => v.index < v.questions.length, {
    path: ['index'],
    error: 'index out of range',
  });
export type TechnicalQuestionRegenerateRequest = z.input<
  typeof technicalQuestionRegenerateRequestSchema
>;

export const technicalQuestionsGenerateResponseSchema = z.object({
  questions: z
    .array(technicalInterviewQuestionSchema)
    .min(TECHNICAL_INTERVIEW_MIN_QUESTIONS)
    .max(TECHNICAL_INTERVIEW_MAX_QUESTIONS),
  /** `id@version` del prompt con el que se generaron (trazabilidad). */
  promptRef: z.string(),
});
export type TechnicalQuestionsGenerateResponse = z.infer<
  typeof technicalQuestionsGenerateResponseSchema
>;

export const technicalQuestionRegenerateResponseSchema = z.object({
  question: technicalInterviewQuestionSchema,
  promptRef: z.string(),
});
export type TechnicalQuestionRegenerateResponse = z.infer<
  typeof technicalQuestionRegenerateResponseSchema
>;

/**
 * Salida de la IA (`technical-questions@1`), validada con Zod. La API comprueba además la
 * cantidad pedida (de más se recortan; de menos es salida inválida y se reintenta).
 */
export const technicalQuestionsOutputSchema = z.object({
  questions: z
    .array(
      z.object({
        text: z.string().trim().min(TECHNICAL_QUESTION_TEXT_MIN).max(TECHNICAL_QUESTION_TEXT_MAX),
        expectedPoints: z.string().trim().min(10).max(TECHNICAL_EXPECTED_POINTS_MAX),
      }),
    )
    .min(1)
    .max(TECHNICAL_INTERVIEW_MAX_QUESTIONS),
});
export type TechnicalQuestionsOutput = z.infer<typeof technicalQuestionsOutputSchema>;

// ---------------------------------------------------------------------------------------------
// Preguntas congeladas de una entrevista (TechnicalQuestionSet.questions)
// ---------------------------------------------------------------------------------------------

export const frozenTechnicalQuestionSchema = technicalInterviewQuestionSchema.extend({
  id: technicalQuestionIdSchema,
  /** 1..8: orden en que se preguntan. */
  order: z.number().int().min(1).max(TECHNICAL_INTERVIEW_MAX_QUESTIONS),
});
export type FrozenTechnicalQuestion = z.infer<typeof frozenTechnicalQuestionSchema>;
export const frozenTechnicalQuestionListSchema = z
  .array(frozenTechnicalQuestionSchema)
  .min(1)
  .max(TECHNICAL_INTERVIEW_MAX_QUESTIONS);

// ---------------------------------------------------------------------------------------------
// Evaluación: technical-eval@1 (salida de la IA, verificada contra la transcripción)
// ---------------------------------------------------------------------------------------------

/** Puntaje por pregunta: 0 (sin respuesta útil o incorrecta) a 4 (completa y precisa). */
export const TECHNICAL_QUESTION_MAX_SCORE = 4;

/** Evidencia verificada: la cita del modelo más el inicio (ms de la ronda) de su segmento. */
export const verifiedTechnicalEvidenceSchema = evidenceSchema.extend({
  startMs: z.number().int().nonnegative(),
});
export type VerifiedTechnicalEvidence = z.infer<typeof verifiedTechnicalEvidenceSchema>;

function technicalEvaluationShape<E extends z.ZodType>(evidence: E) {
  return z.object({
    questions: z
      .array(
        z.object({
          questionId: technicalQuestionIdSchema,
          /** false si la pregunta no llegó a hacerse (tiempo, corte). */
          asked: z.boolean(),
          /** El entrevistador hizo su (única) repregunta. */
          followUpAsked: z.boolean(),
          /** El candidato reconoció con honestidad que no sabía. */
          honestUnknown: z.boolean(),
          /** 0..4; null si no se preguntó o no hay evidencia suficiente. */
          score: z.number().int().min(0).max(TECHNICAL_QUESTION_MAX_SCORE).nullable(),
          rationale: z.string().min(1).max(800),
          /** Qué cubrió y qué faltó respecto de la nota del reclutador (si la había). */
          coverage: z.string().max(600),
          evidence: z.array(evidence).max(3),
        }),
      )
      .min(1)
      .max(TECHNICAL_INTERVIEW_MAX_QUESTIONS),
    strengths: z.array(z.string().min(1).max(300)).max(5),
    concerns: z.array(z.string().min(1).max(300)).max(5),
    summary: z.string().min(1).max(1200),
    recommendation: z.enum(['strong_yes', 'yes', 'mixed', 'no']),
  });
}

/** Lo que devuelve el modelo (`technical-eval@1`). */
export const technicalInterviewEvaluationSchema = technicalEvaluationShape(evidenceSchema);
export type TechnicalInterviewEvaluation = z.infer<typeof technicalInterviewEvaluationSchema>;
/** Lo que se guarda y se muestra: solo evidencia verificada, con su `startMs`. */
export const technicalInterviewEvaluationResultSchema = technicalEvaluationShape(
  verifiedTechnicalEvidenceSchema,
);
export type TechnicalInterviewEvaluationResult = z.infer<
  typeof technicalInterviewEvaluationResultSchema
>;

/**
 * Puntaje 0-100 de la entrevista técnica: promedio de las preguntas con puntaje (0-4 -> 0-100).
 * Una pregunta que no se llegó a hacer cuenta como 0 solo si se hicieron otras (no responder
 * por falta de tiempo no puede subir el promedio); null si ninguna pregunta tiene puntaje.
 */
export function technicalInterviewScore(
  evaluation: Pick<TechnicalInterviewEvaluation | TechnicalInterviewEvaluationResult, 'questions'>,
): number | null {
  const scored = evaluation.questions.map((q) => q.score).filter((s): s is number => s !== null);
  if (scored.length === 0) return null;
  const notAsked = evaluation.questions.filter((q) => !q.asked).length;
  const total = scored.reduce((a, b) => a + b, 0);
  return Math.round((total / ((scored.length + notAsked) * TECHNICAL_QUESTION_MAX_SCORE)) * 100);
}

// ---------------------------------------------------------------------------------------------
// Candidato
// ---------------------------------------------------------------------------------------------

/**
 * Estado de la entrevista técnica para el candidato (nunca las preguntas):
 * - NOT_READY: la ronda conductual no terminó (o la vacante no usa este modo).
 * - READY: puede empezar (pedir el ticket).
 * - IN_PROGRESS: la ronda empezó (puede reconectar si `reconnectsLeft > 0`).
 * - COMPLETED: la ronda terminó (o la entrevista ya pasó esta etapa).
 */
export const technicalInterviewCandidateStateSchema = z.enum([
  'NOT_READY',
  'READY',
  'IN_PROGRESS',
  'COMPLETED',
]);
export type TechnicalInterviewCandidateState = z.infer<
  typeof technicalInterviewCandidateStateSchema
>;

export const technicalInterviewCandidateStatusSchema = z.object({
  state: technicalInterviewCandidateStateSchema,
  persona: personaPublicSchema,
  questionCount: z.number().int().min(0).max(TECHNICAL_INTERVIEW_MAX_QUESTIONS),
  targetMinutes: z.number().int().positive(),
  maxSeconds: z.number().int().positive(),
  roundStatus: roundStatusSchema.nullable(),
  reconnectsLeft: count,
});
export type TechnicalInterviewCandidateStatus = z.infer<
  typeof technicalInterviewCandidateStatusSchema
>;

// ---------------------------------------------------------------------------------------------
// Vista del reclutador (GET .../technical)
// ---------------------------------------------------------------------------------------------

export const technicalRoundDetailSchema = z.object({
  roundId: z.uuid(),
  status: roundStatusSchema,
  startedAt: isoDate.nullable(),
  endedAt: isoDate.nullable(),
  durationMs: count,
  persona: personaPublicSchema,
  language: languageSchema,
  sessions: z.array(
    z.object({
      id: z.uuid(),
      endReason: voiceEndReasonSchema.nullable(),
      durationMs: count,
      latencyP50Ms: z.number().int().nullable(),
      latencyP95Ms: z.number().int().nullable(),
    }),
  ),
  hasRecording: z.boolean(),
  transcript: z.array(transcriptSegmentSchema),
  /** Preguntas congeladas para esta entrevista, con la nota del reclutador. */
  questions: z.array(frozenTechnicalQuestionSchema),
  /** 0 a 100 (technicalInterviewScore); null mientras no haya evaluación o sin evidencia. */
  score: z.number().min(0).max(100).nullable(),
  evaluation: z
    .object({
      result: technicalInterviewEvaluationResultSchema,
      provider: z.string(),
      model: z.string(),
      promptRef: z.string(),
      /** Citas descartadas por no aparecer en la transcripción (transparencia). */
      discardedEvidence: count,
      createdAt: isoDate,
    })
    .nullable(),
});
export type TechnicalRoundDetail = z.infer<typeof technicalRoundDetailSchema>;
