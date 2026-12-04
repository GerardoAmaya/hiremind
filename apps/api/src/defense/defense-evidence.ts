import type {
  DefenseEvaluation,
  DefenseEvaluationResult,
  Evidence,
  Language,
  Speaker,
  VerifiedDefenseEvidence,
} from '@hiremind/shared';
import { normalizeForQuote } from '../behavioral/evidence.js';

export interface DefenseSegment {
  speaker: Speaker;
  text: string;
  /** Inicio del segmento en ms de la ronda. */
  startMs: number;
}

export interface DefenseQuestionRef {
  id: string;
  keyPoints: number;
}

export interface VerifiedDefenseEvaluation {
  evaluation: DefenseEvaluationResult;
  /** Citas descartadas por no aparecer textuales en el segmento del candidato indicado. */
  discarded: number;
}

const NOT_ASKED: Record<Language, string> = {
  es: 'La pregunta no llegó a hacerse o no hubo respuesta verificable.',
  en: 'The question was not asked or there was no verifiable answer.',
};

function emptyDimension(language: Language) {
  return { score: null, rationale: NOT_ASKED[language], evidence: [] };
}

/** Pregunta sin evaluar (no se hizo, o la IA no la devolvió). */
export function notAskedQuestion(
  id: string,
  language: Language,
): DefenseEvaluationResult['questions'][number] {
  return {
    questionId: id,
    asked: false,
    honestUnknown: false,
    keyPoints: [],
    understanding: emptyDimension(language),
    communication: emptyDimension(language),
    coherence: emptyDimension(language),
    summary: NOT_ASKED[language],
  };
}

/**
 * Regla anti-alucinación de la evaluación de la defensa (función pura):
 * - cada cita vale solo si `segmentIndex` apunta a un segmento del CANDIDATO y la cita normalizada
 *   aparece por palabras completas en ese segmento; a las válidas se les agrega su `startMs`;
 * - una dimensión sin evidencia válida pierde su puntaje (null);
 * - un punto clave "cubierto" sin evidencia válida queda como no cubierto; índices fuera de rango
 *   se ignoran;
 * - preguntas desconocidas o repetidas se ignoran, y las del banco que falten quedan como no hechas
 *   (el resultado siempre trae las preguntas elegidas, en su orden);
 * - aiUsage solo si la vacante permitía IA.
 */
export function verifyDefenseEvaluation(
  evaluation: DefenseEvaluation,
  segments: readonly DefenseSegment[],
  questions: readonly DefenseQuestionRef[],
  options: { language: Language; aiAllowed: boolean },
): VerifiedDefenseEvaluation {
  const normalized = segments.map((s) => ({
    speaker: s.speaker,
    text: ` ${normalizeForQuote(s.text)} `,
    startMs: s.startMs,
  }));
  let discarded = 0;
  const keep = (items: readonly Evidence[]): VerifiedDefenseEvidence[] =>
    items.flatMap((item) => {
      const segment = normalized[item.segmentIndex];
      const quote = normalizeForQuote(item.quote);
      const valid =
        segment !== undefined &&
        segment.speaker === 'candidate' &&
        quote.length >= 3 &&
        segment.text.includes(` ${quote} `);
      if (!valid) {
        discarded += 1;
        return [];
      }
      return [{ segmentIndex: item.segmentIndex, quote: item.quote, startMs: segment.startMs }];
    });
  const dimension = (d: DefenseEvaluation['questions'][number]['understanding']) => {
    const evidence = keep(d.evidence);
    return { score: evidence.length === 0 ? null : d.score, rationale: d.rationale, evidence };
  };

  const byId = new Map<string, DefenseEvaluation['questions'][number]>();
  for (const q of evaluation.questions) {
    if (!byId.has(q.questionId)) byId.set(q.questionId, q);
  }
  const verified = questions.map((ref) => {
    const q = byId.get(ref.id);
    if (q === undefined) return notAskedQuestion(ref.id, options.language);
    const seenPoints = new Set<number>();
    const keyPoints = q.keyPoints.flatMap((k) => {
      if (k.index >= ref.keyPoints || seenPoints.has(k.index)) return [];
      seenPoints.add(k.index);
      const evidence = keep(k.evidence);
      return [{ index: k.index, covered: k.covered && evidence.length > 0, evidence }];
    });
    return {
      questionId: q.questionId,
      asked: q.asked,
      honestUnknown: q.honestUnknown,
      keyPoints,
      understanding: dimension(q.understanding),
      communication: dimension(q.communication),
      coherence: dimension(q.coherence),
      summary: q.summary,
    };
  });
  // Las citas de preguntas desconocidas también cuentan como descartadas (transparencia).
  for (const q of evaluation.questions) {
    if (questions.some((ref) => ref.id === q.questionId) && byId.get(q.questionId) === q) continue;
    discarded +=
      q.keyPoints.reduce((n, k) => n + k.evidence.length, 0) +
      q.understanding.evidence.length +
      q.communication.evidence.length +
      q.coherence.evidence.length;
  }

  const { aiUsage, ...rest } = evaluation;
  let verifiedAiUsage: DefenseEvaluationResult['aiUsage'];
  if (aiUsage !== undefined) {
    if (options.aiAllowed)
      verifiedAiUsage = { summary: aiUsage.summary, evidence: keep(aiUsage.evidence) };
    else discarded += aiUsage.evidence.length;
  }
  return {
    evaluation: {
      ...rest,
      questions: verified,
      ...(verifiedAiUsage === undefined ? {} : { aiUsage: verifiedAiUsage }),
    },
    discarded,
  };
}
