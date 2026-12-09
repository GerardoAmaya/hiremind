import { z } from 'zod';
import {
  BEHAVIORAL_QUESTION_TEXT_MAX,
  BEHAVIORAL_QUESTION_TEXT_MIN,
  behavioralTechnicalQuestionSchema,
  TECHNICAL_QUESTIONS_MAX,
} from './hiring.js';
import { technicalQuestionContextSchema } from './technical-interview.js';

/**
 * Asistente de IA para las preguntas técnicas cortas de la ronda conductual. La vacante puede no
 * existir todavía: el contexto llega en el cuerpo (mismo contrato que el asistente de la entrevista
 * técnica).
 * - POST /v1/orgs/:orgId/jobs/behavioral-technical-questions/generate   -> 200
 * - POST /v1/orgs/:orgId/jobs/behavioral-technical-questions/regenerate -> 200
 * OWNER o RECRUITER, rate limit por empresa, cuota diaria de IA de la empresa.
 */
export const behavioralQuestionsGenerateRequestSchema = z.strictObject({
  job: technicalQuestionContextSchema,
  count: z.number().int().min(1).max(TECHNICAL_QUESTIONS_MAX).default(2),
});
export type BehavioralQuestionsGenerateRequest = z.input<
  typeof behavioralQuestionsGenerateRequestSchema
>;

export const behavioralQuestionRegenerateRequestSchema = z
  .strictObject({
    job: technicalQuestionContextSchema,
    /** Lista actual del editor: la nueva no repite ninguna de las demás. */
    questions: z.array(behavioralTechnicalQuestionSchema).min(1).max(TECHNICAL_QUESTIONS_MAX),
    index: z
      .number()
      .int()
      .min(0)
      .max(TECHNICAL_QUESTIONS_MAX - 1),
  })
  .refine((v) => v.index < v.questions.length, { path: ['index'], error: 'index out of range' });
export type BehavioralQuestionRegenerateRequest = z.input<
  typeof behavioralQuestionRegenerateRequestSchema
>;

/** Salida de la IA (`behavioral-technical-questions@1`), validada con Zod. */
export const behavioralQuestionsOutputSchema = z.object({
  questions: z
    .array(
      z
        .string()
        .trim()
        .min(BEHAVIORAL_QUESTION_TEXT_MIN)
        .max(BEHAVIORAL_QUESTION_TEXT_MAX)
        .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u),
    )
    .min(1)
    .max(TECHNICAL_QUESTIONS_MAX),
});
export type BehavioralQuestionsOutput = z.infer<typeof behavioralQuestionsOutputSchema>;

export const behavioralQuestionsGenerateResponseSchema = z.object({
  questions: z.array(z.string()).min(1).max(TECHNICAL_QUESTIONS_MAX),
  promptRef: z.string(),
});
export type BehavioralQuestionsGenerateResponse = z.infer<
  typeof behavioralQuestionsGenerateResponseSchema
>;

export const behavioralQuestionRegenerateResponseSchema = z.object({
  question: z.string(),
  promptRef: z.string(),
});
export type BehavioralQuestionRegenerateResponse = z.infer<
  typeof behavioralQuestionRegenerateResponseSchema
>;
