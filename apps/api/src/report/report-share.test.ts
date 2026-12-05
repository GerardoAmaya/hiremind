import { randomUUID } from 'node:crypto';
import { reportShareSchema } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { toReportShare } from './report-share.service.js';

const now = new Date('2027-03-25T12:00:00Z');
const row = (extra: Partial<Parameters<typeof toReportShare>[0]> = {}) => ({
  id: randomUUID(),
  createdAt: new Date('2027-03-24T12:00:00Z'),
  expiresAt: new Date('2027-03-31T12:00:00Z'),
  revokedAt: null,
  lastViewedAt: null,
  viewCount: 0,
  includeDecision: false,
  ...extra,
});

describe('toReportShare (pure)', () => {
  it('derives the status: revoked wins, then expired, else active', () => {
    expect(toReportShare(row(), now).status).toBe('active');
    expect(toReportShare(row({ expiresAt: now }), now).status).toBe('expired');
    expect(
      toReportShare(row({ revokedAt: new Date('2027-03-25T00:00:00Z'), expiresAt: now }), now)
        .status,
    ).toBe('revoked');
  });

  it('never exposes the token or its hash and matches the contract', () => {
    const share = toReportShare(row({ viewCount: 3, lastViewedAt: now }), now);
    expect(reportShareSchema.parse(share)).toEqual(share);
    expect(Object.keys(share).sort()).toEqual(
      [
        'createdAt',
        'expiresAt',
        'id',
        'includeDecision',
        'lastViewedAt',
        'revokedAt',
        'status',
        'viewCount',
      ].sort(),
    );
  });
});
