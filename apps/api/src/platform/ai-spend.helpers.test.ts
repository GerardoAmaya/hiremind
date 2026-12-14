import { describe, expect, it } from 'vitest';
import {
  aiSpendMonthBounds,
  shortId,
  toSpendItem,
  type SpendAggRow,
  type SpendLookups,
} from './ai-spend.helpers.js';

const now = new Date('2027-04-15T10:00:00Z');
const row = (over: Partial<SpendAggRow>): SpendAggRow => ({
  key: 'k',
  calls: 2,
  failed: 1,
  input: 10,
  output: 5,
  cost: 0.5,
  orgFallback: null,
  jobFallback: null,
  ...over,
});
const lookups: SpendLookups = {
  orgs: new Map([['o1', 'Acme']]),
  jobs: new Map([['j1', { title: 'Backend', orgId: 'o1' }]]),
  interviews: new Map([['i1-aaaa-bbbb', { status: 'COMPLETED', jobId: 'j1' }]]),
};

describe('aiSpendMonthBounds', () => {
  it('defaults to the current UTC month', () => {
    const b = aiSpendMonthBounds(undefined, now);
    expect(b?.key).toBe('2027-04');
    expect(b?.start.toISOString()).toBe('2027-04-01T00:00:00.000Z');
    expect(b?.end.toISOString()).toBe('2027-05-01T00:00:00.000Z');
  });
  it('allows the last 12 months and rejects older or future ones', () => {
    expect(aiSpendMonthBounds('2026-05', now)?.key).toBe('2026-05');
    expect(aiSpendMonthBounds('2026-04', now)).toBeNull();
    expect(aiSpendMonthBounds('2027-05', now)).toBeNull();
  });
  it('rolls December over to January', () => {
    expect(aiSpendMonthBounds('2026-12', now)?.end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('toSpendItem', () => {
  it('computes the share and flags the unattributed row', () => {
    const item = toSpendItem('job', row({ key: null }), lookups, 1);
    expect(item).toMatchObject({ unattributed: true, key: null, share: 0.5 });
    expect(toSpendItem('task', row({}), lookups, 0).share).toBe(0);
  });
  it('flags a deleted job instead of failing', () => {
    expect(toSpendItem('job', row({ key: 'gone', orgFallback: 'o1' }), lookups, 1)).toMatchObject({
      deleted: true,
      label: null,
      orgName: 'Acme',
    });
  });
  it('shows an interview with a short id and no candidate data', () => {
    const item = toSpendItem('interview', row({ key: 'i1-aaaa-bbbb' }), lookups, 1);
    expect(item).toMatchObject({
      label: shortId('i1-aaaa-bbbb'),
      secondaryLabel: 'Backend',
      orgName: 'Acme',
      status: 'COMPLETED',
      deleted: false,
    });
    expect(Object.keys(item)).not.toContain('candidateName');
  });
});
