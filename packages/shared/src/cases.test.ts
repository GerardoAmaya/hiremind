import { describe, expect, it } from 'vitest';
import {
  accountingCaseAnswersDraftSchema,
  accountingCaseAnswersSchema,
  auditCaseAnswersDraftSchema,
  auditCaseAnswersSchema,
  candidateDeliverableSchema,
  hrDeliverableDraftSchema,
  hrDeliverableSchema,
} from './cases.js';
import { challengeTemplateKeySchema } from './challenge.js';
import { jobInputSchema } from './hiring.js';
import { isTemplateAllowed, SUPPORTED_JOB_CATEGORIES, TEMPLATES_BY_CATEGORY } from './roles.js';

const accounting = {
  reconciliationItems: [{ transactionRef: 'LB-0042', kind: 'OUTSTANDING_CHECK', amount: 1250.5 }],
  adjustingEntries: [
    { account: '6105 Comisiones bancarias', debit: 35, credit: 0, memo: 'Comisión' },
    { account: '1105', debit: 0, credit: 35, memo: 'Comisión' },
  ],
  note: 'Nota: la conciliación bancaria de marzo muestra partidas en tránsito y comisiones.',
};

const finding = {
  condition: 'Se pagó dos veces la factura 8812.',
  criteria: 'La política exige verificar duplicados.',
  cause: 'El sistema no bloquea números repetidos.',
  effect: 'Pérdida de 4,300 USD.',
  recommendation: 'Activar el control de duplicados.',
  risk: 'HIGH',
};

const audit = {
  sample: {
    method: 'RANDOM',
    size: 2,
    justification: 'Muestra aleatoria simple sobre la población completa.',
    transactionRefs: ['FAC-0001', 'FAC-0002'],
  },
  exceptions: [{ transactionRef: 'FAC-0002', deviationType: 'DUPLICATE_PAYMENT' }],
  findings: [finding],
};

const scorecardRow = (competency: string, weight: number) => ({
  competency,
  observableIndicators: ['Da ejemplos concretos'],
  weight,
  questions: ['Cuéntame de una vez que...'],
});

const hr = {
  jobProfile: {
    mission: 'Liderar el equipo de soporte para reducir la rotación.',
    responsibilities: ['Coaching semanal', 'Planificar turnos', 'Reportar métricas'],
    requirements: ['3 años liderando equipos', 'Excel intermedio'],
    niceToHave: [],
  },
  scorecard: [
    scorecardRow('Liderazgo', 40),
    scorecardRow('Comunicación', 30),
    scorecardRow('Datos', 30),
  ],
  candidateAssessment: ['P-1', 'P-2', 'P-3'].map((profileRef) => ({
    profileRef,
    recommendation: 'HOLD',
    rationale: 'Cumple los requisitos observables pero falta evidencia de liderazgo.',
  })),
  actionPlan: [{ action: 'Entrevista estructurada', rationale: 'Reduce el sesgo del gerente.' }],
};

describe('F4.5b categories and templates', () => {
  it('publishes every category with its own template', () => {
    expect(SUPPORTED_JOB_CATEGORIES).toEqual(expect.arrayContaining(['ACCOUNTING', 'AUDIT', 'HR']));
    expect(TEMPLATES_BY_CATEGORY.ACCOUNTING).toEqual(['ACCOUNTING']);
    expect(isTemplateAllowed('AUDIT', 'AUDIT')).toBe(true);
    expect(isTemplateAllowed('AUDIT', 'ACCOUNTING')).toBe(false);
    expect(isTemplateAllowed('HR', 'PRODUCT')).toBe(false);
    expect(challengeTemplateKeySchema.options).toEqual(
      expect.arrayContaining(['ACCOUNTING', 'AUDIT', 'HR']),
    );
  });

  it('accepts an HR job and rejects a mismatched template', () => {
    const base = {
      title: 'HR Business Partner',
      description: 'Partner with managers on hiring and retention.',
      level: 'MID',
      stack: ['Selección'],
      language: 'es',
      challengeMinutes: 60,
      aiAllowed: false,
      weights: { behavioral: 25, tests: 25, review: 25, defense: 25 },
      behavioralPersonaId: '00000000-0000-4000-8000-000000000001',
      defensePersonaId: '00000000-0000-4000-8000-000000000002',
    };
    expect(jobInputSchema.safeParse({ ...base, category: 'HR', template: 'HR' }).success).toBe(
      true,
    );
    expect(jobInputSchema.safeParse({ ...base, category: 'HR', template: 'AUDIT' }).success).toBe(
      false,
    );
  });
});

describe('CASE answers', () => {
  it('accepts valid accounting answers and rejects lines with both or neither side', () => {
    expect(accountingCaseAnswersSchema.safeParse(accounting).success).toBe(true);
    const both = structuredClone(accounting);
    both.adjustingEntries[0] = { account: '1105', debit: 10, credit: 10, memo: '' };
    expect(accountingCaseAnswersSchema.safeParse(both).success).toBe(false);
    const none = structuredClone(accounting);
    none.adjustingEntries[0] = { account: '1105', debit: 0, credit: 0, memo: '' };
    expect(accountingCaseAnswersSchema.safeParse(none).success).toBe(false);
  });

  it('is strict: unknown fields, bad refs and 3-decimal amounts are rejected', () => {
    expect(accountingCaseAnswersSchema.safeParse({ ...accounting, extra: 1 }).success).toBe(false);
    const ref = structuredClone(accounting);
    ref.reconciliationItems = [{ transactionRef: 'XX-1', kind: 'BANK_FEE', amount: 10 }];
    expect(accountingCaseAnswersSchema.safeParse(ref).success).toBe(false);
    const decimals = structuredClone(accounting);
    decimals.reconciliationItems = [
      { transactionRef: 'BK-0001', kind: 'BANK_FEE', amount: 10.123 },
    ];
    expect(accountingCaseAnswersSchema.safeParse(decimals).success).toBe(false);
  });

  it('accepts valid audit answers and rejects duplicated sample refs or unknown risk', () => {
    expect(auditCaseAnswersSchema.safeParse(audit).success).toBe(true);
    const dup = structuredClone(audit);
    dup.sample.transactionRefs = ['FAC-0001', 'FAC-0001'];
    expect(auditCaseAnswersSchema.safeParse(dup).success).toBe(false);
    const risk = structuredClone(audit);
    risk.findings = [{ ...finding, risk: 'CRITICAL' }];
    expect(auditCaseAnswersSchema.safeParse(risk).success).toBe(false);
  });

  it('drafts accept half-done work but stay strict', () => {
    expect(accountingCaseAnswersDraftSchema.safeParse({}).success).toBe(true);
    expect(
      accountingCaseAnswersDraftSchema.safeParse({ reconciliationItems: [{ transactionRef: '' }] })
        .success,
    ).toBe(true);
    expect(auditCaseAnswersDraftSchema.safeParse({ findings: [{ condition: 'x' }] }).success).toBe(
      true,
    );
    expect(auditCaseAnswersDraftSchema.safeParse({ note: 'not an audit field' }).success).toBe(
      false,
    );
  });
});

describe('HR deliverable', () => {
  it('accepts a complete deliverable', () => {
    expect(hrDeliverableSchema.safeParse(hr).success).toBe(true);
  });

  it('requires scorecard weights that add up to 100', () => {
    const bad = structuredClone(hr);
    bad.scorecard = [scorecardRow('A', 30), scorecardRow('B', 30), scorecardRow('C', 30)];
    expect(hrDeliverableSchema.safeParse(bad).success).toBe(false);
  });

  it('requires each of the 3 profiles assessed exactly once', () => {
    const bad = structuredClone(hr);
    bad.candidateAssessment = bad.candidateAssessment.map((row) => ({ ...row, profileRef: 'P-1' }));
    expect(hrDeliverableSchema.safeParse(bad).success).toBe(false);
    const short = structuredClone(hr);
    short.candidateAssessment.pop();
    expect(hrDeliverableSchema.safeParse(short).success).toBe(false);
  });

  it('drafts accept partial work', () => {
    expect(hrDeliverableDraftSchema.safeParse({ scorecard: [{ weight: 50 }] }).success).toBe(true);
    expect(hrDeliverableDraftSchema.safeParse({ stories: [] }).success).toBe(false);
  });

  it('the deliverable view carries the template and the HR pair', () => {
    const view = {
      status: 'READY',
      language: 'es',
      durationMinutes: 60,
      template: 'HR',
      case: null,
      draft: null,
      hrCase: null,
      hrDraft: null,
      savedAt: null,
      startedAt: null,
      deadlineAt: null,
      submittedAt: null,
    };
    expect(candidateDeliverableSchema.safeParse(view).success).toBe(true);
  });
});
