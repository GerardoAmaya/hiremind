import type { Persona } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import {
  applyDraft,
  buildJobInput,
  emptyJobForm,
  jobRejection,
  keepMatchingPersonas,
  withDefaultPersonas,
  parseStack,
  stackProblem,
  personasFor,
  selectCategory,
  templatesFor,
  validateJobStep,
} from './job-form';

const persona = (id: string, role: Persona['role'], language: Persona['language']): Persona => ({
  id,
  name: id,
  role,
  language,
  voice: 'Kore',
  personality: 'calm',
  avatarUrl: null,
  global: true,
});

const P = {
  bEs: persona('00000000-0000-4000-8000-000000000001', 'BEHAVIORAL', 'es'),
  bEn: persona('00000000-0000-4000-8000-000000000002', 'BEHAVIORAL', 'en'),
  dEs: persona('00000000-0000-4000-8000-000000000003', 'DEFENSE', 'es'),
};
const personas = [P.bEs, P.bEn, P.dEs];

describe('job form', () => {
  it('parses the stack text into a clean, de-duplicated list', () => {
    expect(parseStack(' React, node ,react,\nPostgres,, ')).toEqual(['React', 'node', 'Postgres']);
    expect(parseStack('')).toEqual([]);
  });

  it('applies an AI draft without touching weights or personas', () => {
    const form = { ...emptyJobForm('es'), behavioralPersonaId: P.bEs.id };
    const next = applyDraft(form, {
      title: 'Backend',
      description: 'Build APIs for payments with NestJS.',
      level: 'SENIOR',
      stack: ['NestJS', 'Postgres'],
      template: 'FULLSTACK',
    });
    expect(next).toMatchObject({
      title: 'Backend',
      level: 'SENIOR',
      stackText: 'NestJS, Postgres',
      template: 'FULLSTACK',
      behavioralPersonaId: P.bEs.id,
      weights: form.weights,
    });
  });

  it('fills the posting lists from the draft and keeps what the draft leaves empty', () => {
    const base = emptyJobForm('es');
    const form = {
      ...base,
      posting: { ...base.posting, benefits: ['Seguro médico'], city: 'San Salvador' },
    };
    const next = applyDraft(form, {
      title: 'Analista contable',
      description: 'Apoya el cierre mensual y las conciliaciones bancarias del área.',
      level: 'JUNIOR',
      stack: ['Excel'],
      template: 'ACCOUNTING',
      category: 'ACCOUNTING',
      responsibilities: ['Conciliar cuentas bancarias', 'Registrar asientos de ajuste'],
      requirements: ['Excel intermedio'],
      benefits: [],
      workplaceType: 'HYBRID',
      employmentType: null,
    });
    expect(next.posting).toMatchObject({
      responsibilities: ['Conciliar cuentas bancarias', 'Registrar asientos de ajuste'],
      requirements: ['Excel intermedio'],
      // El texto no decía beneficios: se conservan los que ya estaban.
      benefits: ['Seguro médico'],
      workplaceType: 'HYBRID',
      employmentType: null,
      city: 'San Salvador',
    });
    expect(next.category).toBe('ACCOUNTING');
  });

  it('filters personas by role and language and drops mismatches on language change', () => {
    expect(personasFor(personas, 'BEHAVIORAL', 'es')).toEqual([P.bEs]);
    const form = {
      ...emptyJobForm('es'),
      behavioralPersonaId: P.bEs.id,
      defensePersonaId: P.dEs.id,
    };
    const switched = keepMatchingPersonas({ ...form, language: 'en' }, personas);
    expect(switched.behavioralPersonaId).toBe('');
    expect(switched.defensePersonaId).toBe('');
    expect(keepMatchingPersonas(form, personas)).toEqual(form);
  });

  it('preselects the first interviewer of each round and keeps an existing choice', () => {
    const empty = emptyJobForm('es');
    const filled = withDefaultPersonas(empty, personas);
    expect(filled.behavioralPersonaId).toBe(personasFor(personas, 'BEHAVIORAL', 'es')[0]?.id);
    expect(filled.defensePersonaId).toBe(personasFor(personas, 'DEFENSE', 'es')[0]?.id);
    expect(filled.behavioralPersonaId).not.toBe('');
    // Lo ya elegido no cambia; sin entrevistadores para el idioma, queda vacío (y el paso lo pide).
    const chosen = { ...empty, behavioralPersonaId: 'otra' };
    expect(withDefaultPersonas(chosen, personas).behavioralPersonaId).toBe('otra');
    expect(withDefaultPersonas(empty, []).defensePersonaId).toBe('');
  });

  it('validates each step only with its own fields', () => {
    const form = emptyJobForm('es');
    const step0 = validateJobStep(form, 0);
    expect(step0.ok).toBe(false);
    if (!step0.ok) {
      expect(Object.keys(step0.errors).sort()).toEqual(['description', 'stack', 'title']);
    }
    // El paso 2 (evaluación técnica: reto por defecto) es válido con los valores por defecto.
    expect(validateJobStep(form, 1).ok).toBe(true);
  });

  it('keeps category and template coherent (F4.5)', () => {
    expect(templatesFor('ENGINEERING')).toEqual(['API', 'FULLSTACK']);
    expect(templatesFor('AUDIT')).toEqual(['AUDIT']);
    expect(templatesFor('ACCOUNTING')).toEqual(['ACCOUNTING']);
    expect(templatesFor('HR')).toEqual(['HR']);
    const qa = selectCategory(emptyJobForm('en'), 'QA');
    expect(qa).toMatchObject({ category: 'QA', template: 'QA' });
    // F4.5b: finanzas y RR. HH. ya se publican y su única plantilla queda elegida sola.
    expect(selectCategory(qa, 'HR')).toMatchObject({ category: 'HR', template: 'HR' });
    expect(selectCategory(qa, 'AUDIT').template).toBe('AUDIT');
    // Volver a ingeniería elige la primera plantilla válida.
    expect(selectCategory(qa, 'ENGINEERING').template).toBe('API');
    // La plantilla del borrador de IA arrastra su categoría.
    const drafted = applyDraft(emptyJobForm('en'), {
      title: 'PO',
      description: 'Own the roadmap of the booking product.',
      level: 'MID',
      stack: ['Jira'],
      template: 'PRODUCT',
    });
    expect(drafted.category).toBe('PRODUCT');
    // Combinación inválida: el paso de evaluación técnica (reto) la marca.
    const bad = validateJobStep({ ...emptyJobForm('en'), category: 'QA', template: 'API' }, 1);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.template).toEqual({ kind: 'invalid' });
  });

  it('maps a 422 from the API to the rejected field', () => {
    expect(jobRejection({ status: 422, message: 'category not available yet' })).toBe('category');
    expect(jobRejection({ status: 422, message: 'template not allowed' })).toBe('template');
    expect(jobRejection({ status: 400, message: 'category' })).toBeNull();
  });

  it('builds the final POST body with the chosen status', () => {
    const form = {
      ...emptyJobForm('en'),
      title: 'Frontend engineer',
      description: 'Own the design system and the web app.',
      stackText: 'React, TypeScript',
      behavioralPersonaId: P.bEn.id,
      defensePersonaId: P.dEs.id,
    };
    const parsed = buildJobInput(form, 'OPEN');
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ status: 'OPEN', stack: ['React', 'TypeScript'] });
    expect(buildJobInput({ ...form, defensePersonaId: '' }, 'DRAFT').success).toBe(false);
  });
});

describe('stack parsing and problems', () => {
  it('drops a trailing period and splits on semicolons', () => {
    expect(parseStack('MySQL; SQL Server.')).toEqual(['MySQL', 'SQL Server']);
  });

  it('accepts long names up to the limit and names the one that is too long', () => {
    expect(stackProblem(['Sistemas tributarios del Ministerio de Hacienda'])).toBeNull();
    expect(stackProblem([])).toEqual({ kind: 'required' });
    expect(stackProblem(Array.from({ length: 16 }, (_, i) => `t${i}`))).toEqual({
      kind: 'tooMany',
    });
    const long = 'x'.repeat(81);
    expect(stackProblem(['React', long])).toEqual({ kind: 'tooLong', item: long });
  });
});
