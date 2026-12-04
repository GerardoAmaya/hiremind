// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { PlatformAuditEntry, PlatformOverview } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AID, orgDetail } from '@/test/admin-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { AdminAudit } from './admin-audit';
import { AdminOrgDetail } from './admin-org-detail';
import { AdminOverview } from './admin-overview';

const router = { replace: vi.fn(), push: vi.fn() };
let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => params,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  params = new URLSearchParams();
});

const usage = {
  calls: 30,
  failedCalls: 2,
  inputTokens: 50000,
  outputTokens: 9000,
  costUsd: 1.2,
  latencyP50Ms: 700,
  latencyP95Ms: 1800,
};

const OVERVIEW: PlatformOverview = {
  generatedAt: '2026-12-03T12:00:00.000Z',
  totals: {
    organizations: 12,
    activeOrganizations: 11,
    suspendedOrganizations: 1,
    demoOrganizations: 4,
    users: 40,
    jobs: 18,
    interviews: 120,
    interviewsToday: 6,
  },
  aiThisMonth: usage,
  platformBudget: { capUsd: 20, spentUsd: 17, ratio: 0.85, state: 'WARNING' },
  aiCostByProvider: [{ ...usage, provider: 'anthropic' }],
  aiCostByDay: [
    { date: '2026-12-02', provider: 'anthropic', calls: 4, costUsd: 0.6 },
    { date: '2026-12-03', provider: 'gemini', calls: 2, costUsd: 0 },
  ],
  voiceThisMonth: { sessions: 9, minutes: 88.5, latencyP50Ms: 610, latencyP95Ms: 980 },
  orgsOverBudgetWarning: 2,
};

const ENTRY: PlatformAuditEntry = {
  id: AID(900),
  createdAt: '2026-12-03T09:00:00.000Z',
  action: 'platform.org.quotas_updated',
  organization: { id: AID(101), name: 'Company 1' },
  targetUser: null,
  actor: { id: AID(1), name: 'Ops', email: 'ops@hiremind.test' },
  reason: 'Pilot with a bigger team',
  before: { interviewsPerDay: null, status: 'ACTIVE' },
  after: { interviewsPerDay: 40, status: 'ACTIVE' },
};

describe('admin pages', () => {
  it('overview shows totals, budget state, the cost chart and the over-budget callout', async () => {
    mockFetch([{ method: 'GET', path: '/admin/overview', status: 200, body: OVERVIEW }]);
    renderWithIntl(<AdminOverview />);
    expect(await screen.findByText('Companies')).toBeTruthy();
    expect(screen.getByText('80 % alert')).toBeTruthy();
    expect(screen.getByText(/2 companies are above 80 %/)).toBeTruthy();
    expect(screen.getByRole('img', { name: /last 30 days/ })).toBeTruthy();
    expect(screen.getByRole('meter', { name: /85%/ })).toBeTruthy();
  });

  it('org detail offers suspend and opens the dialog', async () => {
    const detail = orgDetail();
    mockFetch([
      { method: 'GET', path: `/admin/orgs/${detail.organization.id}`, status: 200, body: detail },
    ]);
    renderWithIntl(<AdminOrgDetail orgId={detail.organization.id} />);
    expect(await screen.findByRole('heading', { name: 'Company 1' })).toBeTruthy();
    expect(screen.getByText('claude-haiku')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    expect(screen.getByRole('dialog', { name: 'Suspend Company 1' })).toBeTruthy();
  });

  it('audit log renders actor, reason and only the changed fields', async () => {
    params = new URLSearchParams('action=platform.org.quotas_updated');
    mockFetch([
      {
        method: 'GET',
        path: '/admin/audit?action=platform.org.quotas_updated&page=1&pageSize=20',
        status: 200,
        body: { items: [ENTRY], page: 1, pageSize: 20, total: 1 },
      },
    ]);
    renderWithIntl(<AdminAudit />);
    const table = await screen.findByRole('table', { name: 'Platform audit log' });
    expect(within(table).getByText('Quotas')).toBeTruthy();
    expect(within(table).getByText('“Pilot with a bigger team”')).toBeTruthy();
    expect(within(table).getByText('interviewsPerDay:')).toBeTruthy();
    expect(within(table).queryByText('status:')).toBeNull();
  });
});
