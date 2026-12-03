import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  InvalidTransitionError,
  jobInputSchema,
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
  });
});
