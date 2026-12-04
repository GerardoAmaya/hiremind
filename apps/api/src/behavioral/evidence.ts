import type { BehavioralEvaluation, Evidence, Speaker } from '@hiremind/shared';

export interface VerifiableSegment {
  speaker: Speaker;
  text: string;
}

export interface VerifiedEvaluation {
  evaluation: BehavioralEvaluation;
  /** Evidencias descartadas por no aparecer textualmente en un segmento del candidato. */
  discarded: number;
}

/**
 * Normaliza para comparar citas: minúsculas, sin acentos, sin puntuación y con espacios simples.
 * Así una cita con otra puntuación o sin tildes sigue contando, pero una paráfrasis no.
 */
export function normalizeForQuote(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Regla anti-alucinación: una evidencia vale solo si `segmentIndex` apunta a un segmento del
 * CANDIDATO y la cita normalizada aparece dentro del texto normalizado de ese segmento (y no es
 * trivial). Una competencia que se queda sin evidencia válida pierde su puntaje (null).
 * Función pura: no toca la base ni la IA.
 */
export function verifyEvaluation(
  evaluation: BehavioralEvaluation,
  segments: readonly VerifiableSegment[],
): VerifiedEvaluation {
  const normalized = segments.map((s) => ({
    speaker: s.speaker,
    text: ` ${normalizeForQuote(s.text)} `,
  }));
  let discarded = 0;

  const keep = (items: readonly Evidence[]): Evidence[] =>
    items.filter((item) => {
      const segment = normalized[item.segmentIndex];
      const quote = normalizeForQuote(item.quote);
      // Comparación por palabras completas: " cita " dentro de " segmento ".
      const valid =
        segment !== undefined &&
        segment.speaker === 'candidate' &&
        quote.length >= 3 &&
        segment.text.includes(` ${quote} `);
      if (!valid) discarded += 1;
      return valid;
    });

  const competencies = evaluation.competencies.map((competency) => {
    const evidence = keep(competency.evidence);
    return { ...competency, evidence, score: evidence.length === 0 ? null : competency.score };
  });
  const stories = evaluation.stories.map((story) => ({ ...story, evidence: keep(story.evidence) }));

  if (evaluation.technical === undefined) {
    return { evaluation: { ...evaluation, competencies, stories }, discarded };
  }
  // Señal técnica: misma regla, pero la cita no trae índice; vale si aparece en algún segmento
  // del candidato. Sin ítems válidos, la señal no se puede sostener: NOT_ASSESSED.
  const candidateTexts = normalized.filter((s) => s.speaker === 'candidate').map((s) => s.text);
  const items = evaluation.technical.items.filter((item) => {
    const quote = normalizeForQuote(item.evidenceQuote);
    const valid = quote.length >= 3 && candidateTexts.some((text) => text.includes(` ${quote} `));
    if (!valid) discarded += 1;
    return valid;
  });
  const technical = {
    ...evaluation.technical,
    items,
    signal: items.length === 0 ? ('NOT_ASSESSED' as const) : evaluation.technical.signal,
  };

  return { evaluation: { ...evaluation, competencies, stories, technical }, discarded };
}
