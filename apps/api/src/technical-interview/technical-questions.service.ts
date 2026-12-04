import { Injectable } from '@nestjs/common';
import { AiError } from '@hiremind/ai';
import {
  technicalQuestionsOutputSchema,
  type TechnicalQuestionRegenerateResponse,
  type TechnicalQuestionsGenerateResponse,
  type TechnicalQuestionContext,
} from '@hiremind/shared';
import type { AuthContext } from '../auth/guards.js';
import { TechnicalAi } from './technical-ai.js';

/** Normaliza una pregunta para detectar repetidas (sin mayúsculas, signos ni espacios extra). */
function questionKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Modo TECHNICAL_INTERVIEW · Asistente de preguntas de la vacante (`technical-questions@1`): genera
 * la lista completa o una sola pregunta de reemplazo. La vacante puede no existir todavía (el
 * asistente corre antes de crearla), así que el contexto llega en el cuerpo, validado en lista
 * blanca. Cada llamada pasa por la cuota diaria de IA de la empresa y queda en AiCall; la salida se
 * valida con Zod y una respuesta incompleta falla de forma controlada (503).
 */
@Injectable()
export class TechnicalQuestionsService {
  constructor(private readonly ai: TechnicalAi) {}

  async generate(
    auth: AuthContext,
    job: TechnicalQuestionContext,
    count: number,
  ): Promise<TechnicalQuestionsGenerateResponse> {
    const result = await this.ai.questions(
      { job, count, keep: [], replacing: null },
      { organizationId: auth.orgId, correlationId: `technical-questions:${auth.orgId}` },
    );
    const questions = this.unique(result.data, []).slice(0, count);
    if (questions.length < count) {
      throw new AiError('invalid_output', 'Not enough technical questions were generated');
    }
    return { questions, promptRef: result.promptRef };
  }

  async regenerate(
    auth: AuthContext,
    job: TechnicalQuestionContext,
    current: readonly string[],
    index: number,
  ): Promise<TechnicalQuestionRegenerateResponse> {
    const keep = current.filter((_, i) => i !== index);
    const replacing = current[index] ?? null;
    const result = await this.ai.questions(
      { job, count: 1, keep, replacing },
      { organizationId: auth.orgId, correlationId: `technical-questions:${auth.orgId}` },
    );
    // La nueva no puede repetir ninguna de las que se quedan ni la que reemplaza.
    const question = this.unique(result.data, [...keep, replacing ?? ''])[0];
    if (question === undefined) {
      throw new AiError('invalid_output', 'No new technical question was generated');
    }
    return { question, promptRef: result.promptRef };
  }

  /** Revalida la salida (la fixture no pasa por AiService) y quita repetidas. */
  private unique(data: unknown, taken: readonly string[]) {
    const parsed = technicalQuestionsOutputSchema.safeParse(data);
    if (!parsed.success) {
      throw new AiError('invalid_output', 'Technical questions failed validation');
    }
    const seen = new Set(taken.map(questionKey).filter((k) => k.length > 0));
    return parsed.data.questions.flatMap((q) => {
      const key = questionKey(q.text);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ text: q.text, expectedPoints: q.expectedPoints }];
    });
  }
}
