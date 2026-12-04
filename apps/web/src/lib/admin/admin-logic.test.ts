import { describe, expect, it, vi } from 'vitest';
import { adminSession } from '@/test/admin-fixtures';
import { auditListQuery, orgListQuery } from '../api/admin';
import { buildCostChart } from './chart';
import { decideAdminAccess } from './guard';
import {
  auditStateToSearch,
  DEFAULT_ORG_STATE,
  nextOrgSort,
  orgStateToSearch,
  parseAuditState,
  parseOrgState,
  totalPages,
} from './org-query';

const cookies =
  (...names: string[]) =>
  (name: string) =>
    names.includes(name);

describe('decideAdminAccess (server guard)', () => {
  it('returns not_found without any session cookie and never calls the API', async () => {
    const fetchMe = vi.fn();
    expect(await decideAdminAccess({ hasCookie: cookies(), fetchMe })).toBe('not_found');
    expect(fetchMe).not.toHaveBeenCalled();
  });

  it('returns not_found for a regular member', async () => {
    const fetchMe = vi.fn(async () => ({ status: 200, body: adminSession(false) }));
    expect(await decideAdminAccess({ hasCookie: cookies('hm_at'), fetchMe })).toBe('not_found');
  });

  it('treats a missing flag as not admin', async () => {
    const session = adminSession(true);
    const user: Record<string, unknown> = { ...session.user };
    delete user.isPlatformAdmin;
    const body = { ...session, user };
    const fetchMe = vi.fn(async () => ({ status: 200, body }));
    expect(await decideAdminAccess({ hasCookie: cookies('hm_at'), fetchMe })).toBe('not_found');
  });

  it('allows a platform admin', async () => {
    const fetchMe = vi.fn(async () => ({ status: 200, body: adminSession(true) }));
    expect(await decideAdminAccess({ hasCookie: cookies('hm_at'), fetchMe })).toBe('allow');
  });

  it('defers to the client on 401, network errors, 5xx or refresh-only sessions', async () => {
    const at = cookies('hm_at');
    expect(
      await decideAdminAccess({
        hasCookie: at,
        fetchMe: async () => ({ status: 401, body: null }),
      }),
    ).toBe('defer');
    expect(await decideAdminAccess({ hasCookie: at, fetchMe: async () => null })).toBe('defer');
    expect(
      await decideAdminAccess({
        hasCookie: at,
        fetchMe: () => Promise.reject(new Error('boom')),
      }),
    ).toBe('defer');
    expect(
      await decideAdminAccess({
        hasCookie: at,
        fetchMe: async () => ({ status: 503, body: null }),
      }),
    ).toBe('defer');
    const fetchMe = vi.fn();
    expect(await decideAdminAccess({ hasCookie: cookies('hm_rt'), fetchMe })).toBe('defer');
    expect(fetchMe).not.toHaveBeenCalled();
  });
});

describe('org list URL state', () => {
  it('parses a whitelisted query and drops invalid values', () => {
    const state = parseOrgState(
      new URLSearchParams('q=acme&status=SUSPENDED&includeDemo=true&sort=aiCost&order=asc&page=3'),
    );
    expect(state).toEqual({
      q: 'acme',
      status: 'SUSPENDED',
      includeDemo: true,
      sort: 'aiCost',
      order: 'asc',
      page: 3,
    });
    expect(parseOrgState(new URLSearchParams('status=EVIL&sort=password&order=x&page=-2'))).toEqual(
      DEFAULT_ORG_STATE,
    );
  });

  it('serializes only non-default values', () => {
    expect(orgStateToSearch(DEFAULT_ORG_STATE)).toBe('');
    expect(orgStateToSearch({ ...DEFAULT_ORG_STATE, q: ' acme ', page: 2 })).toBe('?q=acme&page=2');
    expect(orgStateToSearch({ ...DEFAULT_ORG_STATE, sort: 'name', order: 'asc' })).toBe(
      '?sort=name&order=asc',
    );
  });

  it('toggles the order on the same column and picks a sensible default on a new one', () => {
    expect(nextOrgSort(DEFAULT_ORG_STATE, 'createdAt')).toEqual({
      sort: 'createdAt',
      order: 'asc',
    });
    expect(nextOrgSort(DEFAULT_ORG_STATE, 'name')).toEqual({ sort: 'name', order: 'asc' });
    expect(nextOrgSort(DEFAULT_ORG_STATE, 'aiCost')).toEqual({ sort: 'aiCost', order: 'desc' });
  });

  it('builds API queries with the contract field names', () => {
    expect(orgListQuery({ q: '  ', sort: 'name', order: 'asc', page: 1, pageSize: 20 })).toBe(
      '?sort=name&order=asc&page=1&pageSize=20',
    );
    expect(orgListQuery({ q: 'a&b', status: 'ACTIVE', includeDemo: true })).toBe(
      '?q=a%26b&status=ACTIVE&includeDemo=true',
    );
    expect(auditListQuery({ action: 'platform.org.suspended', page: 2 })).toBe(
      '?action=platform.org.suspended&page=2',
    );
  });

  it('computes total pages with a minimum of one', () => {
    expect(totalPages(0, 20)).toBe(1);
    expect(totalPages(41, 20)).toBe(3);
  });

  it('parses the audit filters and ignores a non-UUID orgId', () => {
    expect(parseAuditState(new URLSearchParams('orgId=../x&action=nope&page=2'))).toEqual({
      orgId: null,
      userId: null,
      action: null,
      page: 2,
    });
    expect(
      auditStateToSearch({
        orgId: '00000000-0000-4000-8000-000000000101',
        userId: null,
        action: 'org.ai_budget.warning',
        page: 1,
      }),
    ).toBe('?orgId=00000000-0000-4000-8000-000000000101&action=org.ai_budget.warning');
  });
});

describe('buildCostChart', () => {
  it('fills 30 UTC days, sums per provider and ignores rows out of range', () => {
    const chart = buildCostChart(
      [
        { date: '2026-12-03', provider: 'anthropic', calls: 2, costUsd: 0.5 },
        { date: '2026-12-03', provider: 'gemini', calls: 1, costUsd: 0.25 },
        { date: '2026-11-04', provider: 'groq', calls: 1, costUsd: 0.1 },
        { date: '2026-10-01', provider: 'old', calls: 1, costUsd: 9 },
      ],
      '2026-12-03T23:00:00.000Z',
    );
    expect(chart.days).toHaveLength(30);
    expect(chart.days[0]).toBe('2026-11-04');
    expect(chart.days[29]).toBe('2026-12-03');
    expect(chart.providers).toEqual(['anthropic', 'gemini', 'groq']);
    expect(chart.values['2026-12-03']).toEqual({ anthropic: 0.5, gemini: 0.25 });
    expect(chart.total).toBeCloseTo(0.85);
  });
});
