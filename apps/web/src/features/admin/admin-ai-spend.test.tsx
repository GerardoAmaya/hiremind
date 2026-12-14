// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { PlatformAiSpend } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AID } from '@/test/admin-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { parseSpendState, spendApiQuery, spendStateToSearch } from '@/lib/admin/spend-query';
import { AdminAiSpend } from './admin-ai-spend';

const router = { replace: vi.fn(), push: vi.fn() };
let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => params,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.replace.mockClear();
  params = new URLSearchParams();
});

const base = {
  calls: 3,
  failedCalls: 0,
  inputTokens: 1000,
  outputTokens: 500,
  costUsd: 0.5,
  share: 0.5,
  status: null,
  unattributed: false,
  deleted: false,
  orgId: null,
  orgName: null,
  secondaryLabel: null,
};

const SPEND: PlatformAiSpend = {
  groupBy: 'job',
  period: '2026-12',
  totals: {
    calls: 10,
    failedCalls: 1,
    inputTokens: 5000,
    outputTokens: 2000,
    costUsd: 1,
    interviewsWithSpend: 2,
    avgCostPerInterviewUsd: 0.25,
  },
  items: [
    { ...base, key: AID(7), label: 'Backend Dev', secondaryLabel: 'Acme', orgName: 'Acme' },
    { ...base, key: null, label: null, unattributed: true, share: 0.3, costUsd: 0.3 },
    { ...base, key: AID(8), label: null, deleted: true, share: 0.2, costUsd: 0.2 },
  ],
  page: 1,
  pageSize: 20,
  total: 41,
};

describe('admin AI spend', () => {
  it('shows totals, rows (job, unattributed, deleted) and server pagination', async () => {
    params = new URLSearchParams('groupBy=job');
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/admin/ai-spend?groupBy=job&page=1&pageSize=20',
        status: 200,
        body: SPEND,
      },
    ]);
    renderWithIntl(<AdminAiSpend />);
    expect(await screen.findByText('Backend Dev')).toBeTruthy();
    expect(screen.getByText('Average per interview')).toBeTruthy();
    expect(screen.getByText('No job')).toBeTruthy();
    expect(screen.getByText('Deleted job')).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
    expect(callsTo(fetchMock, 'GET', '/admin/ai-spend?groupBy=job&page=1&pageSize=20')).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(router.replace).toHaveBeenCalledWith('/admin/ai-spend?groupBy=job&page=2', {
      scroll: false,
    });
  });

  it('changes the grouping through the URL and resets the page', async () => {
    params = new URLSearchParams('groupBy=job&page=3');
    mockFetch([
      {
        method: 'GET',
        path: '/admin/ai-spend?groupBy=job&page=3&pageSize=20',
        status: 200,
        body: SPEND,
      },
    ]);
    renderWithIntl(<AdminAiSpend />);
    await screen.findByText('Backend Dev');
    fireEvent.click(screen.getByRole('radio', { name: 'By interview' }));
    expect(router.replace).toHaveBeenCalledWith('/admin/ai-spend?groupBy=interview', {
      scroll: false,
    });
  });

  it('shows a quiet notice when the API does not have the endpoint yet (404)', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/admin/ai-spend?groupBy=task&page=1&pageSize=20',
        status: 404,
        body: { error: 'not_found', message: 'Not found' },
      },
    ]);
    renderWithIntl(<AdminAiSpend />);
    expect(await screen.findByText(/not available yet/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the empty state', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/admin/ai-spend?groupBy=task&page=1&pageSize=20',
        status: 200,
        body: { ...SPEND, groupBy: 'task', items: [], total: 0 },
      },
    ]);
    renderWithIntl(<AdminAiSpend />);
    const table = await screen.findByRole('table');
    expect(within(table).getByText('No AI spend in this period.')).toBeTruthy();
  });

  it('maps task keys to a label and falls back to the key for unknown tasks', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/admin/ai-spend?groupBy=task&page=1&pageSize=20',
        status: 200,
        body: {
          ...SPEND,
          groupBy: 'task',
          items: [
            { ...base, key: 'code_review', label: null },
            { ...base, key: 'brand_new_task', label: null },
          ],
        },
      },
    ]);
    renderWithIntl(<AdminAiSpend />);
    expect(await screen.findByText('Code review')).toBeTruthy();
    expect(screen.getAllByText('brand_new_task').length).toBeGreaterThan(0);
  });
});

describe('spend URL state', () => {
  it('parses in a whitelist and omits defaults', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    const state = parseSpendState(
      new URLSearchParams(`groupBy=nope&month=1999-01&orgId=x&page=-2`),
      now,
    );
    expect(state).toEqual({ groupBy: 'task', month: null, orgId: null, page: 1 });
    expect(spendStateToSearch(state)).toBe('');
    const full = parseSpendState(
      new URLSearchParams(`groupBy=interview&month=2026-10&orgId=${AID(5)}&page=2`),
      now,
    );
    expect(spendStateToSearch(full)).toBe(
      `?groupBy=interview&month=2026-10&orgId=${AID(5)}&page=2`,
    );
    expect(spendApiQuery(full)).toBe(
      `?groupBy=interview&month=2026-10&orgId=${AID(5)}&page=2&pageSize=20`,
    );
  });
});
