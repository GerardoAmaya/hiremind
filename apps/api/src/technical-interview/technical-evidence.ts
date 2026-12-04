import type {
  Evidence,
  Language,
  Speaker,
  TechnicalInterviewEvaluation,
  TechnicalInterviewEvaluationResult,
  VerifiedTechnicalEvidence,
} from '@hiremind/shared';
import { normalizeForQuote } from '../behavioral/evidence.js';

export interface TechnicalSegment {
  speaker: Speaker;
  text: string;
  /** Inicio del segmento en ms de la ronda. */
  startMs: number;
}

export interface VerifiedTechnicalEvaluation {
  evaluation: TechnicalInterviewEvaluationResult;
  /** Citas descartadas por no aparecer textuales en el segmento del candidato indicado. */
  discarded: number;
}

const NOT_ASKED: Record<Language, string> = {
  es: 'La pregunta no llegó a hacerse o no hubo respuesta verificable.',
  en: 'The question was not asked or there was no verifiable answer.',
};

/** Pregunta sin evaluar (no se hizo, o la IA no la devolvió). */
export function notAskedTechnicalQuestion(
  id: string,
  language: Language,
): TechnicalInterviewEvaluationResult['questions'][number] {
  return {
    questionId: id,
    asked: false,
    followUpAsked: false,
    honestUnknown: false,
    score: null,
    rationale: NOT_ASKED[language],
    coverage: '',
    evidence: [],
  };
}

/**
 * Regla anti-alucinación de la entrevista técnica (función pura):
 * - cada cita vale solo si `segmentIndex` apunta a un segmento del CANDIDATO y la cita normalizada
 *   aparece por palabras completas en ese segmento; a las válidas se les agrega su `startMs`;
 * - una pregunta con puntaje que se queda sin evidencia válida pierde su puntaje (null);
 * - una pregunta marcada como no hecha nunca tiene puntaje;
 * - preguntas desconocidas o repetidas se ignoran, y las congeladas que falten quedan como no
 *   hechas (el resultado siempre trae todas las preguntas, en su orden).
 */
export function verifyTechnicalEvaluation(
  evaluation: TechnicalInterviewEvaluation,
  segments: readonly TechnicalSegment[],
  questionIds: readonly string[],
  language: Language,
): VerifiedTechnicalEvaluation {
  const normalized = segments.map((s) => ({
    speaker: s.speaker,
    text: ` ${normalizeForQuote(s.text)} `,
    startMs: s.startMs,
  }));
  let discarded = 0;
  const keep = (items: readonly Evidence[]): VerifiedTechnicalEvidence[] =>
    items.flatMap((item) => {
      const segment = normalized[item.segmentIndex];
      const quote = normalizeForQuote(item.quote);
      if (
        segment === undefined ||
        segment.speaker !== 'candidate' ||
        quote.length < 3 ||
        !segment.text.includes(` ${quote} `)
      ) {
        discarded += 1;
        return [];
      }
      return [{ ...item, startMs: segment.startMs }];
    });

  const byId = new Map<string, TechnicalInterviewEvaluation['questions'][number]>();
  for (const q of evaluation.questions) {
    if (questionIds.includes(q.questionId) && !byId.has(q.questionId)) byId.set(q.questionId, q);
    else discarded += q.evidence.length;
  }
  const questions = questionIds.map((id) => {
    const q = byId.get(id);
    if (q === undefined) return notAskedTechnicalQuestion(id, language);
    const evidence = q.asked ? keep(q.evidence) : [];
    if (!q.asked) discarded += q.evidence.length;
    return {
      questionId: id,
      asked: q.asked,
      followUpAsked: q.asked && q.followUpAsked,
      honestUnknown: q.asked && q.honestUnknown,
      score: q.asked && evidence.length > 0 ? q.score : null,
      rationale: q.rationale,
      coverage: q.coverage,
      evidence,
    };
  });
  return {
    evaluation: {
      questions,
      strengths: evaluation.strengths,
      concerns: evaluation.concerns,
      summary: evaluation.summary,
      recommendation: evaluation.recommendation,
    },
    discarded,
  };
}
