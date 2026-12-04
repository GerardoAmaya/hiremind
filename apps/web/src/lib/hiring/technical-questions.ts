import {
  isTechnicalQuestionCountValid,
  TECHNICAL_EXPECTED_POINTS_MAX,
  TECHNICAL_INTERVIEW_MAX_QUESTIONS,
  TECHNICAL_QUESTION_TEXT_MAX,
  TECHNICAL_QUESTION_TEXT_MIN,
  technicalQuestionContextSchema,
  type JobCategory,
  type JobInput,
  type Locale,
  type TechnicalInterviewQuestion,
  type TechnicalQuestionContext,
} from '@hiremind/shared';

/**
 * Fila del editor de preguntas de la entrevista técnica. `key` es estable (React y el foco tras
 * reordenar); el texto y los puntos esperados van en crudo hasta guardar.
 */
export interface QuestionRow {
  readonly key: string;
  readonly text: string;
  /** Puntos que cubre una buena respuesta; vacío = sin nota. Solo se usan para calificar. */
  readonly expectedPoints: string;
}

let rowSeq = 0;
/** Clave única de fila dentro de la sesión del navegador. */
export function newRowKey(): string {
  rowSeq += 1;
  return `q${String(rowSeq)}`;
}

export function emptyRow(): QuestionRow {
  return { key: newRowKey(), text: '', expectedPoints: '' };
}

export function rowsFromQuestions(list: readonly TechnicalInterviewQuestion[]): QuestionRow[] {
  return list.map((q) => ({
    key: newRowKey(),
    text: q.text,
    expectedPoints: q.expectedPoints ?? '',
  }));
}

/** Filas -> cuerpo del contrato (recortado; sin nota = null). */
export function questionsFromRows(rows: readonly QuestionRow[]): TechnicalInterviewQuestion[] {
  return rows.map((row) => {
    const points = row.expectedPoints.trim();
    return { text: row.text.trim(), expectedPoints: points === '' ? null : points };
  });
}

/** Mueve la fila `index` una posición (-1 sube, +1 baja); fuera de rango no cambia nada. */
export function moveRow(rows: readonly QuestionRow[], index: number, delta: -1 | 1): QuestionRow[] {
  const target = index + delta;
  if (index < 0 || index >= rows.length || target < 0 || target >= rows.length) return [...rows];
  const next = [...rows];
  const [row] = next.splice(index, 1);
  if (row) next.splice(target, 0, row);
  return next;
}

export function canAddRow(rows: readonly QuestionRow[]): boolean {
  return rows.length < TECHNICAL_INTERVIEW_MAX_QUESTIONS;
}

export type RowProblem = 'textShort' | 'textLong' | 'pointsLong';

/** Qué le falta a una fila para pasar el contrato (o null si está bien). */
export function rowProblem(row: QuestionRow): RowProblem | null {
  const text = row.text.trim().length;
  if (text < TECHNICAL_QUESTION_TEXT_MIN) return 'textShort';
  if (text > TECHNICAL_QUESTION_TEXT_MAX) return 'textLong';
  if (row.expectedPoints.trim().length > TECHNICAL_EXPECTED_POINTS_MAX) return 'pointsLong';
  return null;
}

export type QuestionListProblem =
  | { readonly kind: 'count'; readonly count: number }
  | { readonly kind: 'rows'; readonly first: number }
  | { readonly kind: 'duplicate'; readonly first: number };

const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/** Por qué la lista no se puede guardar en modo TECHNICAL_INTERVIEW (o null si está lista). */
export function questionListProblem(rows: readonly QuestionRow[]): QuestionListProblem | null {
  if (!isTechnicalQuestionCountValid(rows.length)) return { kind: 'count', count: rows.length };
  const bad = rows.findIndex((row) => rowProblem(row) !== null);
  if (bad >= 0) return { kind: 'rows', first: bad };
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const key = normalize(row.text);
    if (seen.has(key)) return { kind: 'duplicate', first: i };
    seen.add(key);
  }
  return null;
}

/** Contexto de la vacante para la IA (lo del paso 1); null si todavía no pasa el contrato. */
export function technicalContextOf(job: {
  readonly title: string;
  readonly description: string;
  readonly level: JobInput['level'];
  readonly stack: readonly string[];
  readonly category: JobCategory;
  readonly language: Locale;
}): TechnicalQuestionContext | null {
  const parsed = technicalQuestionContextSchema.safeParse({
    title: job.title.trim(),
    description: job.description.trim(),
    level: job.level,
    stack: [...job.stack],
    category: job.category,
    language: job.language,
  });
  return parsed.success ? parsed.data : null;
}
