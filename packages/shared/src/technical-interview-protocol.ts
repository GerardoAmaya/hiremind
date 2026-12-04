import { z } from 'zod';

/**
 * Modo de evaluación técnica por vacante · primitivas compartidas por hiring.ts (vacante), la API,
 * el gateway de voz y la web. Vive aparte (solo depende de zod) para que hiring.ts y
 * technical-interview.ts lo usen sin importaciones circulares. El flujo completo y las rutas están
 * documentados en technical-interview.ts.
 */

/**
 * - CHALLENGE (por defecto, lo de siempre): reto -> calificación -> defensa por voz.
 * - TECHNICAL_INTERVIEW: sin reto, sin calificación y sin defensa. Tras la ronda conductual, el
 *   entrevistador técnico (persona de la defensa) hace por voz las preguntas fijas de la vacante.
 */
export const evaluationModeSchema = z.enum(['CHALLENGE', 'TECHNICAL_INTERVIEW']);
export type EvaluationMode = z.infer<typeof evaluationModeSchema>;
export const DEFAULT_EVALUATION_MODE: EvaluationMode = 'CHALLENGE';

/** Preguntas de la entrevista técnica: el reclutador elige entre 5 y 8 (6 por defecto). */
export const TECHNICAL_INTERVIEW_MIN_QUESTIONS = 5;
export const TECHNICAL_INTERVIEW_MAX_QUESTIONS = 8;
export const DEFAULT_TECHNICAL_INTERVIEW_QUESTIONS = 6;
export const TECHNICAL_QUESTION_TEXT_MIN = 10;
export const TECHNICAL_QUESTION_TEXT_MAX = 400;
export const TECHNICAL_EXPECTED_POINTS_MAX = 600;

/** Duración objetivo de la entrevista técnica y tope duro (el gateway corta con `time_limit`). */
export const TECHNICAL_TARGET_MINUTES = 25;
export const TECHNICAL_MAX_SECONDS = 28 * 60;
/** Reconexiones permitidas por ronda técnica. */
export const TECHNICAL_MAX_RECONNECTS = 2;
/** Repreguntas máximas por pregunta: una sola, y solo si la respuesta fue superficial. */
export const TECHNICAL_MAX_FOLLOW_UPS = 1;

/** Id estable de una pregunta congelada para una entrevista (t1..t8, en el orden de la vacante). */
export const technicalQuestionIdSchema = z.string().regex(/^t[1-8]$/);
export type TechnicalQuestionId = z.infer<typeof technicalQuestionIdSchema>;

/** Id de la pregunta en la posición `index` (0..7). */
export function technicalQuestionId(index: number): TechnicalQuestionId {
  return `t${String(index + 1)}`;
}

/**
 * Pregunta tal como la escribe o edita el reclutador. `expectedPoints` es opcional (lo que cubre
 * una buena respuesta; la IA lo puede sugerir) y se usa para calificar. Cadena vacía = sin nota.
 */
export const technicalInterviewQuestionInputSchema = z.strictObject({
  text: z.string().trim().min(TECHNICAL_QUESTION_TEXT_MIN).max(TECHNICAL_QUESTION_TEXT_MAX),
  expectedPoints: z
    .string()
    .trim()
    .max(TECHNICAL_EXPECTED_POINTS_MAX)
    .nullish()
    .transform((v) => (v === undefined || v === null || v === '' ? null : v)),
});
export type TechnicalInterviewQuestionInput = z.input<typeof technicalInterviewQuestionInputSchema>;

/** Pregunta guardada en la vacante (normalizada: sin nota = null). */
export const technicalInterviewQuestionSchema = z.object({
  text: z.string().min(TECHNICAL_QUESTION_TEXT_MIN).max(TECHNICAL_QUESTION_TEXT_MAX),
  expectedPoints: z.string().max(TECHNICAL_EXPECTED_POINTS_MAX).nullable(),
});
export type TechnicalInterviewQuestion = z.infer<typeof technicalInterviewQuestionSchema>;

/**
 * Lista de preguntas de la vacante. Hasta 8 siempre; el mínimo de 5 se exige solo cuando el modo
 * es TECHNICAL_INTERVIEW (así una vacante CHALLENGE puede conservar un borrador incompleto).
 */
export const technicalInterviewQuestionListSchema = z
  .array(technicalInterviewQuestionInputSchema)
  .max(TECHNICAL_INTERVIEW_MAX_QUESTIONS);

/**
 * Pesos del modo TECHNICAL_INTERVIEW en %: conductual + entrevista técnica, deben sumar 100.
 * Los pesos del modo CHALLENGE (roundWeightsSchema, 20/30/25/25) no cambian.
 */
export const technicalInterviewWeightsSchema = z
  .strictObject({
    behavioral: z.number().int().min(0).max(100),
    technical: z.number().int().min(0).max(100),
  })
  .refine((w) => w.behavioral + w.technical === 100, { error: 'weights must add up to 100' });
export type TechnicalInterviewWeights = z.infer<typeof technicalInterviewWeightsSchema>;
export const DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS: TechnicalInterviewWeights = {
  behavioral: 30,
  technical: 70,
};

/** true si la lista cumple el mínimo y el máximo del modo TECHNICAL_INTERVIEW. */
export function isTechnicalQuestionCountValid(count: number): boolean {
  return count >= TECHNICAL_INTERVIEW_MIN_QUESTIONS && count <= TECHNICAL_INTERVIEW_MAX_QUESTIONS;
}
