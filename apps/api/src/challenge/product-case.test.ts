import { candidateProductCaseSchema, type GeneratedProductCase } from '@hiremind/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadSampleProductCase } from './challenge-samples.js';
import {
  candidateProductCase,
  detectLanguage,
  validateGeneratedProductCase,
} from './product-case.js';

let sample: GeneratedProductCase;

beforeAll(async () => {
  sample = await loadSampleProductCase();
});

describe('product case semantic validation', () => {
  it('accepts the Spanish sample for a Spanish job', () => {
    expect(validateGeneratedProductCase(sample, 'es')).toEqual([]);
  });

  it('rejects rubric weights that do not add up to 100 and out-of-order rubric keys', () => {
    const broken = structuredClone(sample);
    const [first, second] = broken.rubric;
    if (first === undefined || second === undefined) throw new Error('rubric');
    first.weight = 35;
    second.key = 'R-5';
    const errors = validateGeneratedProductCase(broken, 'es');
    expect(errors).toContain('rubric weights must add up to 100 (got 105)');
    expect(errors).toContain('rubric criterion 2 must be R-2');
  });

  it('rejects repeated and non-contiguous backlog ids', () => {
    const broken = structuredClone(sample);
    const [, second, third] = broken.messyBacklog;
    if (second === undefined || third === undefined) throw new Error('backlog');
    second.id = 'B-1';
    third.id = 'B-9';
    const errors = validateGeneratedProductCase(broken, 'es');
    expect(errors).toContain('backlog id B-1 is repeated');
    expect(errors).toContain('backlog item 2 must have id B-2 (ids are contiguous)');
    expect(errors).toContain('backlog item 3 must have id B-3 (ids are contiguous)');
  });

  it('rejects a case written in another language than the job (the stakeholder speaks it)', () => {
    const errors = validateGeneratedProductCase(sample, 'en');
    expect(errors).toContain('the business context must be written in English');
    expect(errors).toContain('the stakeholder must be written in English');
    // Sin comprobar idioma (muestra fija de desarrollo).
    expect(validateGeneratedProductCase(sample, null)).toEqual([]);
  });

  it('detects Spanish and English, and abstains on short texts', () => {
    expect(
      detectLanguage('La cadena quiere que los clientes pidan desde la app y que no hagan fila.'),
    ).toBe('es');
    expect(
      detectLanguage('The chain wants the customers to order from the app and to skip the line.'),
    ).toBe('en');
    expect(detectLanguage('MVP B-1 B-2')).toBeNull();
  });
});

describe('candidate view of the case', () => {
  it('hides the expected insights and the rubric descriptors', () => {
    const view = candidateProductCase(sample);
    expect(candidateProductCaseSchema.safeParse(view).success).toBe(true);
    expect(view).not.toHaveProperty('expectedInsights');
    expect(view.rubric).toEqual(
      sample.rubric.map((r) => ({ key: r.key, title: r.title, weight: r.weight })),
    );
    const serialized = JSON.stringify(view);
    for (const insight of sample.expectedInsights) expect(serialized).not.toContain(insight);
    for (const level of sample.rubric.flatMap((r) => r.levels))
      expect(serialized).not.toContain(level);
  });
});
