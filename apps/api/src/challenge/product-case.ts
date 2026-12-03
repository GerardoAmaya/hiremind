import type { GeneratedProductCase, Language } from '@hiremind/shared';
import { candidateProductCaseSchema } from '@hiremind/shared';
import type { z } from 'zod';

/** Palabras muy frecuentes de cada idioma: bastan para distinguir español de inglés. */
const STOPWORDS: Record<Language, ReadonlySet<string>> = {
  es: new Set([
    'el',
    'la',
    'los',
    'las',
    'de',
    'del',
    'que',
    'y',
    'en',
    'un',
    'una',
    'para',
    'con',
    'por',
    'es',
    'son',
    'se',
    'su',
    'sus',
    'al',
    'lo',
    'como',
    'más',
    'pero',
    'no',
    'muy',
    'esta',
    'este',
  ]),
  en: new Set([
    'the',
    'of',
    'and',
    'to',
    'in',
    'a',
    'an',
    'is',
    'are',
    'for',
    'with',
    'on',
    'that',
    'this',
    'by',
    'it',
    'as',
    'be',
    'from',
    'at',
    'or',
    'not',
    'we',
    'our',
    'they',
    'their',
    'have',
    'has',
  ]),
};

/** Idioma dominante de un texto, o null si no hay señal suficiente. */
export function detectLanguage(text: string): Language | null {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  let es = 0;
  let en = 0;
  for (const word of words) {
    if (STOPWORDS.es.has(word)) es += 1;
    if (STOPWORDS.en.has(word)) en += 1;
  }
  if (es + en < 5) return null;
  if (es >= en * 2) return 'es';
  if (en >= es * 2) return 'en';
  return null;
}

/**
 * Verificaciones semánticas de un caso PRODUCT, después de Zod: rúbrica que suma 100 con claves
 * R-1..R-n, backlog B-1..B-n sin huecos ni repetidos e idioma de la vacante (el stakeholder lo
 * interpreta el avatar en la defensa, en el idioma de la vacante).
 */
export function validateGeneratedProductCase(
  productCase: GeneratedProductCase,
  /** null: no se comprueba el idioma (muestra fija de desarrollo). */
  language: Language | null,
): string[] {
  const errors: string[] = [];

  const weights = productCase.rubric.reduce((sum, criterion) => sum + criterion.weight, 0);
  if (weights !== 100) errors.push(`rubric weights must add up to 100 (got ${String(weights)})`);
  productCase.rubric.forEach((criterion, index) => {
    const expected = `R-${String(index + 1)}`;
    if (criterion.key !== expected)
      errors.push(`rubric criterion ${String(index + 1)} must be ${expected}`);
  });

  const seen = new Set<string>();
  productCase.messyBacklog.forEach((item, index) => {
    if (seen.has(item.id)) errors.push(`backlog id ${item.id} is repeated`);
    seen.add(item.id);
    const expected = `B-${String(index + 1)}`;
    if (item.id !== expected) {
      errors.push(
        `backlog item ${String(index + 1)} must have id ${expected} (ids are contiguous)`,
      );
    }
  });

  if (language === null) return errors;
  const expectedName = language === 'es' ? 'Spanish' : 'English';
  const checks: [string, string][] = [
    ['business context', productCase.businessContext],
    [
      'stakeholder',
      [
        productCase.stakeholder.role,
        productCase.stakeholder.personality,
        ...productCase.stakeholder.goals,
      ].join(' '),
    ],
    ['task', productCase.task],
    ['customer notes', productCase.customerNotes.map((n) => n.quote).join(' ')],
  ];
  for (const [label, text] of checks) {
    const detected = detectLanguage(text);
    if (detected !== null && detected !== language) {
      errors.push(`the ${label} must be written in ${expectedName}`);
    }
  }
  return errors;
}

export type CandidateProductCase = z.infer<typeof candidateProductCaseSchema>;

/** Lo que ve el candidato: sin puntos clave y con la rúbrica reducida a títulos y pesos. */
export function candidateProductCase(productCase: GeneratedProductCase): CandidateProductCase {
  // Lista blanca explícita: un campo nuevo del caso no se filtra al candidato por accidente.
  return candidateProductCaseSchema.parse({
    title: productCase.title,
    businessContext: productCase.businessContext,
    stakeholder: productCase.stakeholder,
    customerNotes: productCase.customerNotes,
    metrics: productCase.metrics,
    messyBacklog: productCase.messyBacklog,
    constraints: productCase.constraints,
    task: productCase.task,
    rubric: productCase.rubric.map((r) => ({ key: r.key, title: r.title, weight: r.weight })),
  });
}
