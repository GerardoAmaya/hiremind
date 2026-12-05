import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  candidateListQuerySchema,
  DECISION_REASON_MAX,
  decisionAllowed,
  interviewDecisionInputSchema,
  interviewStatusSchema,
  InvalidTransitionError,
  jobInputSchema,
  hiringErrorResponseSchema,
  jobPatchSchema,
  roundWeightsSchema,
} from './hiring.js';

describe('interview state machine', () => {
  it('sigue el flujo feliz completo', () => {
    const path = [
      'INVITED',
      'CONSENTED',
      'BEHAVIORAL',
      'CHALLENGE',
      'GRADING',
      'DEFENSE',
      'EVALUATING',
      'COMPLETED',
    ] as const;
    path.slice(1).forEach((to, i) => {
      expect(canTransition(path[i] ?? 'INVITED', to)).toBe(true);
    });
  });

  it('no permite saltar rondas ni volver atrás', () => {
    expect(canTransition('INVITED', 'BEHAVIORAL')).toBe(false);
    expect(canTransition('CHALLENGE', 'BEHAVIORAL')).toBe(false);
    expect(() => {
      assertTransition('GRADING', 'COMPLETED');
    }).toThrow(InvalidTransitionError);
  });

  it('cancela desde cualquier estado no terminal y nunca desde uno terminal', () => {
    expect(canTransition('DEFENSE', 'CANCELLED')).toBe(true);
    expect(canTransition('COMPLETED', 'CANCELLED')).toBe(false);
    expect(canTransition('EXPIRED', 'CONSENTED')).toBe(false);
  });
});

describe('job contract', () => {
  it('exige que los pesos sumen 100', () => {
    expect(
      roundWeightsSchema.safeParse({ behavioral: 20, tests: 30, review: 25, defense: 25 }).success,
    ).toBe(true);
    expect(
      roundWeightsSchema.safeParse({ behavioral: 50, tests: 30, review: 25, defense: 25 }).success,
    ).toBe(false);
  });

  it('aplica los valores por defecto del plan', () => {
    const job = jobInputSchema.parse({
      title: 'Backend Engineer',
      description: 'Construye APIs en NestJS con PostgreSQL y colas.',
      level: 'MID',
      stack: ['NestJS', 'PostgreSQL'],
      language: 'es',
      template: 'API',
      behavioralPersonaId: '0b9d1f8e-3c4a-4f5b-9a6d-1e2f3a4b5c6d',
      defensePersonaId: '1c8e2a9f-4d5b-4a6c-8b7e-2f3a4b5c6d7e',
    });
    expect(job.weights).toEqual({ behavioral: 20, tests: 30, review: 25, defense: 25 });
    expect(job.challengeMinutes).toBe(60);
    expect(job.status).toBe('DRAFT');
    expect(job.technicalQuestions).toBe(2);
  });

  it('acota las preguntas técnicas a un entero entre 0 y 3', () => {
    const base = {
      title: 'Backend Engineer',
      description: 'Construye APIs en NestJS con PostgreSQL y colas.',
      level: 'MID',
      stack: ['NestJS'],
      language: 'es',
      template: 'API',
      behavioralPersonaId: '0b9d1f8e-3c4a-4f5b-9a6d-1e2f3a4b5c6d',
      defensePersonaId: '1c8e2a9f-4d5b-4a6c-8b7e-2f3a4b5c6d7e',
    };
    for (const n of [0, 1, 2, 3]) {
      expect(jobInputSchema.parse({ ...base, technicalQuestions: n }).technicalQuestions).toBe(n);
    }
    for (const n of [-1, 4, 1.5, '2']) {
      expect(jobInputSchema.safeParse({ ...base, technicalQuestions: n }).success).toBe(false);
    }
  });
});

describe('jobPatchSchema', () => {
  it('no aplica defaults: un PATCH parcial no pisa otros campos', () => {
    expect(jobPatchSchema.parse({ title: 'Backend dev' })).toEqual({ title: 'Backend dev' });
  });

  it('acepta preguntas técnicas 0..3 sin default', () => {
    expect(jobPatchSchema.parse({ technicalQuestions: 0 })).toEqual({ technicalQuestions: 0 });
    expect(jobPatchSchema.safeParse({ technicalQuestions: 4 }).success).toBe(false);
  });

  it('rechaza campos desconocidos', () => {
    expect(jobPatchSchema.safeParse({ organizationId: crypto.randomUUID() }).success).toBe(false);
  });
});

describe('hiringErrorResponseSchema', () => {
  it('acepta los códigos de auth y los de IA de F2', () => {
    const ok = (error: string) => hiringErrorResponseSchema.safeParse({ error, message: 'x' });
    expect(ok('forbidden').success).toBe(true);
    expect(ok('quota_exceeded').success).toBe(true);
    expect(ok('ai_unavailable').success).toBe(true);
    expect(ok('nope').success).toBe(false);
  });
});

describe('interviewDecisionInputSchema', () => {
  const parse = (value: unknown) => interviewDecisionInputSchema.safeParse(value);

  it('acepta descartar con motivo recortado y sin aviso por defecto', () => {
    const result = parse({ decision: 'REJECTED', reason: '  falta experiencia \n en APIs ' });
    expect(result.success && result.data).toEqual({
      decision: 'REJECTED',
      reason: 'falta experiencia \n en APIs',
      notifyCandidate: false,
    });
  });

  it('rechaza motivo largo, caracteres de control y campos de más', () => {
    expect(
      parse({ decision: 'REJECTED', reason: 'x'.repeat(DECISION_REASON_MAX + 1) }).success,
    ).toBe(false);
    expect(parse({ decision: 'REJECTED', reason: 'a\u0007b' }).success).toBe(false);
    expect(parse({ decision: 'REJECTED', extra: 1 }).success).toBe(false);
    expect(parse({ decision: 'MAYBE' }).success).toBe(false);
  });

  it('deshacer no lleva motivo y solo descartar puede avisar al candidato', () => {
    expect(parse({ decision: 'PENDING' }).success).toBe(true);
    expect(parse({ decision: 'PENDING', reason: 'x' }).success).toBe(false);
    expect(parse({ decision: 'HIRED', notifyCandidate: true }).success).toBe(false);
    expect(parse({ decision: 'REJECTED', notifyCandidate: true }).success).toBe(true);
  });

  it('el código candidate_archived es parte del contrato de errores', () => {
    expect(
      hiringErrorResponseSchema.safeParse({ error: 'candidate_archived', message: 'x' }).success,
    ).toBe(true);
  });
});

describe('candidateListQuerySchema', () => {
  it('por defecto oculta archivados y solo acepta true/false', () => {
    expect(candidateListQuerySchema.parse({})).toEqual({ includeArchived: false });
    expect(candidateListQuerySchema.parse({ includeArchived: 'true' })).toEqual({
      includeArchived: true,
    });
    expect(candidateListQuerySchema.safeParse({ includeArchived: '1' }).success).toBe(false);
    expect(candidateListQuerySchema.safeParse({ other: 'x' }).success).toBe(false);
  });
});

describe('decisionAllowed', () => {
  const statuses = interviewStatusSchema.options;

  it('discarding and undoing are always allowed', () => {
    for (const status of statuses) {
      expect(decisionAllowed('REJECTED', status)).toBe(true);
      expect(decisionAllowed('PENDING', status)).toBe(true);
    }
  });

  it('hiring needs the evaluation completed', () => {
    expect(statuses.filter((s) => decisionAllowed('HIRED', s))).toEqual(['COMPLETED']);
  });

  it('advancing is allowed until the process stops (cancelled or expired)', () => {
    expect(statuses.filter((s) => !decisionAllowed('ADVANCED', s)).sort()).toEqual([
      'CANCELLED',
      'EXPIRED',
    ]);
  });
});
