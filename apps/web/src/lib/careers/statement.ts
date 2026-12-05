/**
 * Frase principal del héroe de careers, de la primera fuente que exista:
 * 1. el lema de la empresa (fase B),
 * 2. la primera oración de su "sobre nosotros",
 * 3. una frase derivada de sus áreas ("Buscamos personas para Ingeniería, QA y 1 área más.").
 * Pura y sin i18n: quien llama pasa los textos ya traducidos.
 */

/** Largo máximo de la frase tomada del "sobre nosotros". */
export const STATEMENT_MAX = 160;
const SENTENCE_MIN = 20;

/**
 * Primera oración del texto: hasta el primer ". " (o "? ", "! ") dentro de los 160 caracteres; si
 * no hay, los primeros 160 caracteres cortados en un espacio, con "…".
 */
export function firstSentence(text: string, max: number = STATEMENT_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length === 0) return '';
  // Una oración de menos de 20 caracteres suele ser una abreviatura ("S.A. de C.V."): se sigue.
  for (const match of flat.matchAll(/[.!?](?=\s)/g)) {
    if (match.index >= max) break;
    if (match.index >= SENTENCE_MIN) return flat.slice(0, match.index + 1);
  }
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

export type StatementSource = 'tagline' | 'about' | 'areas' | 'none';

export interface Statement {
  readonly source: StatementSource;
  readonly text: string;
}

export interface StatementInput {
  readonly tagline?: string | null | undefined;
  readonly about: string | null;
  /** Nombres de las áreas ya traducidos, en orden. */
  readonly areas: readonly string[];
  /** Arma la frase de áreas: recibe la lista ya unida ("Ingeniería, QA y 1 área más"). */
  readonly areasSentence: (list: string) => string;
  /** Une nombres como conjunción del idioma (Intl.ListFormat de next-intl). */
  readonly joinList: (items: readonly string[]) => string;
  /** "N áreas más" ya traducido. */
  readonly moreAreas: (count: number) => string;
  /** Largo máximo de la oración del "sobre nosotros" (160 en el héroe, 280 en la tarjeta). */
  readonly max?: number | undefined;
}

/** Con 4 o más áreas se nombran 3 y el resto se resume en "y N más". */
export const STATEMENT_AREAS_SHOWN = 3;

export function pickStatement(input: StatementInput): Statement {
  const tagline = input.tagline?.trim();
  if (tagline) return { source: 'tagline', text: tagline };
  if (input.about !== null && input.about.trim() !== '') {
    return { source: 'about', text: firstSentence(input.about, input.max) };
  }
  if (input.areas.length === 0) return { source: 'none', text: '' };
  const named =
    input.areas.length > STATEMENT_AREAS_SHOWN
      ? [
          ...input.areas.slice(0, STATEMENT_AREAS_SHOWN),
          input.moreAreas(input.areas.length - STATEMENT_AREAS_SHOWN),
        ]
      : input.areas;
  return { source: 'areas', text: input.areasSentence(input.joinList(named)) };
}

/**
 * Lo que el "sobre nosotros" agrega a la frase: el resto del texto si la frase es su primera
 * oración; el texto completo si la frase vino de otra fuente (o se cortó con "…").
 */
export function aboutRest(about: string | null, statement: Statement): string {
  if (about === null) return '';
  const flat = about.replace(/\s+/g, ' ').trim();
  if (statement.source === 'about' && flat.startsWith(statement.text)) {
    return flat.slice(statement.text.length).trim();
  }
  return about.trim();
}
