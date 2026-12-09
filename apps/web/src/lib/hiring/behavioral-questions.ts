import {
  BEHAVIORAL_QUESTION_TEXT_MAX,
  BEHAVIORAL_QUESTION_TEXT_MIN,
  behavioralTechnicalQuestionSchema,
  TECHNICAL_QUESTIONS_MAX,
} from '@hiremind/shared';
import { newRowKey } from './technical-questions';

/**
 * Preguntas técnicas cortas de la ronda conductual (opcionales, 0 a 3). Fila con clave estable
 * (React y foco tras reordenar); el texto va en crudo hasta guardar.
 */
export interface ShortQuestionRow {
  readonly key: string;
  readonly text: string;
}

export function emptyShortRow(): ShortQuestionRow {
  return { key: newRowKey(), text: '' };
}

export function shortRowsFromTexts(texts: readonly string[]): ShortQuestionRow[] {
  return texts.map((text) => ({ key: newRowKey(), text }));
}

/** Filas -> cuerpo del contrato (recortado). */
export function shortTextsFromRows(rows: readonly ShortQuestionRow[]): string[] {
  return rows.map((row) => row.text.trim());
}

export function canAddShortRow(rows: readonly ShortQuestionRow[]): boolean {
  return rows.length < TECHNICAL_QUESTIONS_MAX;
}

export type ShortRowProblem = 'textShort' | 'textLong' | 'invalid';

/** Qué le falta a una fila para pasar el contrato (o null si está bien). */
export function shortRowProblem(row: ShortQuestionRow): ShortRowProblem | null {
  const length = row.text.trim().length;
  if (length < BEHAVIORAL_QUESTION_TEXT_MIN) return 'textShort';
  if (length > BEHAVIORAL_QUESTION_TEXT_MAX) return 'textLong';
  return behavioralTechnicalQuestionSchema.safeParse(row.text).success ? null : 'invalid';
}

/** Índice de la primera fila con problemas (o -1). */
export function firstShortProblem(rows: readonly ShortQuestionRow[]): number {
  return rows.findIndex((row) => shortRowProblem(row) !== null);
}
