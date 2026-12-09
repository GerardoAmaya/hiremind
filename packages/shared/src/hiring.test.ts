import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  candidateListQuerySchema,
  candidateSearchSchema,
  INTERVIEW_LANES,
  interviewListQuerySchema,
  laneStatuses,
  DECISION_REASON_MAX,
  decisionAllowed,
  interviewDecisionInputSchema,
  interviewStatusSchema,
  InvalidTransitionError,
  effectiveTechnicalQuestionCount,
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
    expect(candidateListQuerySchema.parse({})).toEqual({ includeArchived: false, limit: 25 });
    expect(candidateListQuerySchema.parse({ includeArchived: 'true' })).toEqual({
      includeArchived: true,
      limit: 25,
    });
    expect(candidateListQuerySchema.safeParse({ includeArchived: '1' }).success).toBe(false);
    expect(candidateListQuerySchema.safeParse({ other: 'x' }).success).toBe(false);
  });

  it('no acepta la búsqueda en la query (va en el cuerpo de /search)', () => {
    expect(candidateListQuerySchema.safeParse({ q: 'ana' }).success).toBe(false);
  });
});

describe('candidateSearchSchema', () => {
  it('acepta búsqueda acotada y una vacía no filtra', () => {
    expect(candidateSearchSchema.parse({ q: '  ana ' })).toEqual({
      q: 'ana',
      includeArchived: false,
      limit: 25,
    });
    expect(candidateSearchSchema.parse({ q: '   ' }).q).toBeUndefined();
    expect(candidateSearchSchema.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
    expect(candidateSearchSchema.safeParse({ q: ['a', 'b'] }).success).toBe(false);
  });

  it('valida página y filtros en lista blanca', () => {
    expect(candidateSearchSchema.parse({ includeArchived: true, limit: 100 }).limit).toBe(100);
    expect(candidateSearchSchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(candidateSearchSchema.safeParse({ limit: '10' }).success).toBe(false);
    expect(candidateSearchSchema.safeParse({ includeArchived: 'true' }).success).toBe(false);
    expect(candidateSearchSchema.safeParse({ cursor: 'nope' }).success).toBe(false);
    expect(candidateSearchSchema.safeParse({ other: 'x' }).success).toBe(false);
  });
});

describe('interviewListQuerySchema', () => {
  it('acepta filtros en lista blanca y rechaza lo demás', () => {
    expect(interviewListQuerySchema.parse({ lane: 'inProgress', decision: 'HIRED' })).toEqual({
      lane: 'inProgress',
      decision: 'HIRED',
      limit: 25,
    });
    expect(interviewListQuerySchema.safeParse({ lane: 'other' }).success).toBe(false);
    expect(interviewListQuerySchema.safeParse({ decision: 'hired' }).success).toBe(false);
    expect(interviewListQuerySchema.safeParse({ candidateId: 'x' }).success).toBe(false);
    expect(interviewListQuerySchema.safeParse({ status: 'INVITED' }).success).toBe(false);
  });

  it('cada estado pertenece a un solo carril', () => {
    const all = INTERVIEW_LANES.flatMap((l) => l.statuses);
    expect([...all].sort()).toEqual([...interviewStatusSchema.options].sort());
    expect(laneStatuses('closed')).toEqual(['EXPIRED', 'CANCELLED']);
  });
});

describe('decisionAllowed', () => {
  const statuses = interviewStatusSchema.options;
  const decisions = ['PENDING', 'ADVANCED', 'HIRED', 'REJECTED'] as const;

  it('never allows setting the decision the interview already has', () => {
    for (const status of statuses) {
      for (const d of decisions) expect(decisionAllowed(d, d, status)).toBe(false);
    }
  });

  it('undoing is allowed from any decision and status', () => {
    for (const status of statuses) {
      expect(decisionAllowed('ADVANCED', 'PENDING', status)).toBe(true);
      expect(decisionAllowed('HIRED', 'PENDING', status)).toBe(true);
      expect(decisionAllowed('REJECTED', 'PENDING', status)).toBe(true);
    }
  });

  it('a hired or discarded interview only allows undo', () => {
    for (const status of statuses) {
      expect(decisionAllowed('HIRED', 'REJECTED', status)).toBe(false);
      expect(decisionAllowed('HIRED', 'ADVANCED', status)).toBe(false);
      expect(decisionAllowed('REJECTED', 'HIRED', status)).toBe(false);
      expect(decisionAllowed('REJECTED', 'ADVANCED', status)).toBe(false);
    }
  });

  it('discarding is allowed from pending or advanced in any status', () => {
    for (const status of statuses) {
      expect(decisionAllowed('PENDING', 'REJECTED', status)).toBe(true);
      expect(decisionAllowed('ADVANCED', 'REJECTED', status)).toBe(true);
    }
  });

  it('hiring needs the evaluation completed, from pending or advanced', () => {
    expect(statuses.filter((s) => decisionAllowed('PENDING', 'HIRED', s))).toEqual(['COMPLETED']);
    expect(statuses.filter((s) => decisionAllowed('ADVANCED', 'HIRED', s))).toEqual(['COMPLETED']);
  });

  it('advancing needs a started, live process and no decision yet', () => {
    expect(statuses.filter((s) => !decisionAllowed('PENDING', 'ADVANCED', s)).sort()).toEqual([
      'CANCELLED',
      'CONSENTED',
      'EXPIRED',
      'INVITED',
    ]);
  });
});

describe('behavioralTechnicalQuestions', () => {
  const base = {
    title: 'Backend Engineer',
    description: 'Construye y mantiene servicios backend para pagos en tiempo real.',
    level: 'MID',
    stack: ['Node.js'],
    language: 'es',
    template: 'API',
    behavioralPersonaId: '0b9d1f8e-3c4a-4f5b-9a6d-1e2f3a4b5c6d',
    defensePersonaId: '1c8e2a9f-4d5b-4a6c-8b7e-2f3a4b5c6d7e',
  };
  const q = 'Cuando NO usarias una cola de mensajes?';

  it('defaults to an empty list and accepts up to 3 single-line questions', () => {
    expect(jobInputSchema.parse(base).behavioralTechnicalQuestions).toEqual([]);
    const ok = jobInputSchema.parse({ ...base, behavioralTechnicalQuestions: [q, q, q] });
    expect(ok.behavioralTechnicalQuestions).toHaveLength(3);
  });

  it('rejects more than 3, too short, too long and multi-line questions', () => {
    const bad = (list: string[]) =>
      jobInputSchema.safeParse({ ...base, behavioralTechnicalQuestions: list }).success;
    expect(bad([q, q, q, q])).toBe(false);
    expect(bad(['corta'])).toBe(false);
    expect(bad(['x'.repeat(301)])).toBe(false);
    expect(bad([`${q}\nsegunda linea`])).toBe(false);
    expect(bad([`${q}\u0007`])).toBe(false);
  });

  it('patch accepts the list and the effective count follows it', () => {
    expect(jobPatchSchema.parse({ behavioralTechnicalQuestions: [q] })).toEqual({
      behavioralTechnicalQuestions: [q],
    });
    expect(effectiveTechnicalQuestionCount([q, q], 1)).toBe(2);
    expect(effectiveTechnicalQuestionCount([], 1)).toBe(1);
    expect(effectiveTechnicalQuestionCount(undefined, 0)).toBe(0);
  });
});
