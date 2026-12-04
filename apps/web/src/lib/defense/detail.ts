import type {
  DefenseBankStatus,
  DefenseBankView,
  DefenseEvaluationResult,
  DefenseHighlight,
  DefenseQuestion,
  DefenseQuestionKind,
} from '@hiremind/shared';
import type { Tone } from '../hiring/status';

/** El banco se vuelve a pedir mientras se arma (PENDING o GENERATING). */
export function shouldPollBank(status: DefenseBankStatus): boolean {
  return status === 'PENDING' || status === 'GENERATING';
}

/** 3 s, 4.8 s, 7.7 s... hasta 20 s: armar el banco suele tardar menos de un minuto. */
export function nextBankPollDelay(attempt: number): number {
  return Math.min(20_000, Math.round(3_000 * 1.6 ** Math.max(0, attempt)));
}

export function bankTone(status: DefenseBankStatus): Tone {
  switch (status) {
    case 'PENDING':
    case 'GENERATING':
      return 'amber';
    case 'READY':
      return 'pass';
    case 'UNAVAILABLE':
      return 'fail';
  }
}

export function kindTone(kind: DefenseQuestionKind): 'amber' | 'candidate' | 'neutral' {
  switch (kind) {
    case 'decision':
      return 'amber';
    case 'scenario':
      return 'candidate';
    case 'missing':
      return 'neutral';
  }
}

/** Elegidas en el orden de la llamada, luego alternas y al final descartadas. */
export function groupQuestions(questions: readonly DefenseQuestion[]) {
  const selected = questions
    .filter((q) => q.status === 'selected')
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  return {
    selected,
    alternate: questions.filter((q) => q.status === 'alternate'),
    discarded: questions.filter((q) => q.status === 'discarded'),
  };
}

type EvaluatedQuestion = DefenseEvaluationResult['questions'][number];

/** Cobertura de puntos clave [0, 1]; null si la evaluación no trae puntos. */
export function coverage(question: EvaluatedQuestion): number | null {
  if (question.keyPoints.length === 0) return null;
  return question.keyPoints.filter((k) => k.covered).length / question.keyPoints.length;
}

/** Etiqueta de rango de líneas ("12" o "12-18"). */
export function linesLabel(startLine: number, endLine: number): string {
  return startLine === endLine ? String(startLine) : `${String(startLine)}-${String(endLine)}`;
}

/** Resaltados en orden de la llamada. */
export function sortHighlights(highlights: readonly DefenseHighlight[]): DefenseHighlight[] {
  return [...highlights].sort((a, b) => a.atMs - b.atMs || a.seq - b.seq);
}

export type HighlightView =
  | {
      readonly kind: 'code';
      readonly path: string;
      readonly code: string;
      readonly startLine: number;
      readonly highlight: { readonly startLine: number; readonly endLine: number };
    }
  | { readonly kind: 'evidence'; readonly label: string; readonly excerpt: string }
  | null;

/**
 * Qué se ve al elegir un resaltado de la línea de tiempo. El reclutador no recibe los archivos
 * completos: se usa el fragmento verificado del ancla que contiene (o cruza) ese rango, con la
 * banda en las líneas señaladas. Primero el ancla de la misma pregunta. null si no hay fragmento.
 */
export function highlightView(
  bank: DefenseBankView | null,
  highlight: DefenseHighlight,
): HighlightView {
  if (!bank) return null;
  const ordered = [...bank.questions].sort(
    (a, b) =>
      Number(b.id === highlight.questionId) - Number(a.id === highlight.questionId) ||
      Number(a.status === 'discarded') - Number(b.status === 'discarded'),
  );
  for (const q of ordered) {
    const anchor = q.anchor;
    if (highlight.kind === 'code' && anchor.kind === 'code') {
      if (anchor.path !== highlight.path || anchor.excerpt === '') continue;
      const from = Math.max(anchor.startLine, highlight.startLine);
      const to = Math.min(anchor.endLine, highlight.endLine);
      if (from > to) continue;
      return {
        kind: 'code',
        path: anchor.path,
        code: anchor.excerpt,
        startLine: anchor.startLine,
        highlight: { startLine: from, endLine: to },
      };
    }
    if (highlight.kind === 'evidence' && anchor.kind === 'evidence') {
      if (anchor.ref !== highlight.ref || anchor.excerpt === '') continue;
      return { kind: 'evidence', label: anchor.label || anchor.ref, excerpt: anchor.excerpt };
    }
  }
  return null;
}
