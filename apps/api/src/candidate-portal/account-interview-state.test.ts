import type { InterviewStatus } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { accountInterviewState } from './candidate-portal.service.js';

const NOW = new Date('2026-12-04T12:00:00.000Z');
const FUTURE = new Date('2026-12-05T12:00:00.000Z');
const PAST = new Date('2026-12-03T12:00:00.000Z');

function state(
  status: InterviewStatus,
  linkExpiresAt = FUTURE,
  extra: { dataDeletionRequestedAt?: Date; dataPurgedAt?: Date } = {},
) {
  return accountInterviewState(
    {
      status,
      linkExpiresAt,
      dataDeletionRequestedAt: extra.dataDeletionRequestedAt ?? null,
      dataPurgedAt: extra.dataPurgedAt ?? null,
    },
    NOW,
  );
}

describe('accountInterviewState', () => {
  it('is available while the candidate still has something to do (GRADING leads to defense)', () => {
    for (const status of [
      'INVITED',
      'CONSENTED',
      'BEHAVIORAL',
      'CHALLENGE',
      'GRADING',
      'DEFENSE',
      'TECHNICAL',
    ] as const) {
      expect(state(status)).toBe('available');
    }
  });

  it('is in_review once the candidate finished and the company evaluates', () => {
    expect(state('EVALUATING')).toBe('in_review');
  });

  it('separates a renewable expired link from a terminal EXPIRED interview', () => {
    expect(state('INVITED', PAST)).toBe('expired');
    expect(state('BEHAVIORAL', PAST)).toBe('expired');
    expect(state('EXPIRED')).toBe('ended');
    expect(state('EXPIRED', PAST)).toBe('ended');
  });

  it('maps the other terminal states and deletion requests', () => {
    expect(state('COMPLETED')).toBe('completed');
    expect(state('CANCELLED')).toBe('closed');
    expect(state('INVITED', FUTURE, { dataDeletionRequestedAt: PAST })).toBe('closed');
    expect(state('COMPLETED', FUTURE, { dataPurgedAt: PAST })).toBe('closed');
  });
});
