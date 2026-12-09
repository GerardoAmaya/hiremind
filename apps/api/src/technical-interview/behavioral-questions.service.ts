import { Injectable } from '@nestjs/common';
import { AiError } from '@hiremind/ai';
import {
  behavioralQuestionsOutputSchema,
  type BehavioralQuestionRegenerateResponse,
  type BehavioralQuestionsGenerateResponse,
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
 * Asistente de las preguntas técnicas cortas de la ronda conductual (`behavioral-technical-questions@1`).
 * La vacante puede no existir todavía: el contexto llega en el cuerpo, validado en lista blanca.
 * Cada llamada pasa por la cuota diaria de IA de la empresa y queda en AiCall; la salida se valida
 * con Zod y una respuesta incompleta falla de forma controlada (503). Sin datos personales en logs:
 * solo se usa el id de la empresa como correlación.
 */
@Injectable()
export class BehavioralQuestionsService {
  constructor(private readonly ai: TechnicalAi) {}

  async generate(
    auth: AuthContext,
    job: TechnicalQuestionContext,
    count: number,
  ): Promise<BehavioralQuestionsGenerateResponse> {
    const result = await this.ai.behavioralQuestions(
      { job, count, keep: [], replacing: null },
      { organizationId: auth.orgId, correlationId: `behavioral-questions:${auth.orgId}` },
    );
    const questions = this.unique(result.data, []).slice(0, count);
    if (questions.length < 1) {
      throw new AiError('invalid_output', 'No technical question was generated');
    }
    return { questions, promptRef: result.promptRef };
  }

  async regenerate(
    auth: AuthContext,
    job: TechnicalQuestionContext,
    current: readonly string[],
    index: number,
  ): Promise<BehavioralQuestionRegenerateResponse> {
    const keep = current.filter((_, i) => i !== index);
    const replacing = current[index] ?? null;
    const result = await this.ai.behavioralQuestions(
      { job, count: 1, keep, replacing },
      { organizationId: auth.orgId, correlationId: `behavioral-questions:${auth.orgId}` },
    );
    const question = this.unique(result.data, [...keep, replacing ?? ''])[0];
    if (question === undefined) {
      throw new AiError('invalid_output', 'No new technical question was generated');
    }
    return { question, promptRef: result.promptRef };
  }

  /** Revalida la salida (la fixture no pasa por AiService) y quita repetidas. */
  private unique(data: unknown, taken: readonly string[]): string[] {
    const parsed = behavioralQuestionsOutputSchema.safeParse(data);
    if (!parsed.success) {
      throw new AiError('invalid_output', 'Behavioral technical questions failed validation');
    }
    const seen = new Set(taken.map(questionKey).filter((k) => k.length > 0));
    return parsed.data.questions.filter((q) => {
      const key = questionKey(q);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
}
