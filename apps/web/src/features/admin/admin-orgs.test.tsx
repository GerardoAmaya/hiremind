// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orgItem, orgList } from '@/test/admin-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { AdminOrgs } from './admin-orgs';

const replace = vi.fn();
// Router estable, como el de Next (si cambiara en cada render, useResource volvería a pedir).
const router = { replace, push: vi.fn() };
let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => params,
}));

const DEFAULT_PATH = '/admin/orgs?sort=createdAt&order=desc&page=1&pageSize=20';

beforeEach(() => {
  replace.mockReset();
  params = new URLSearchParams();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('AdminOrgs', () => {
  it('requests the first page with default sort and renders the rows', async () => {
    const fetch = mockFetch([{ method: 'GET', path: DEFAULT_PATH, status: 200, body: orgList(2) }]);
    renderWithIntl(<AdminOrgs />);
    expect(await screen.findByRole('link', { name: 'Company 1' })).toBeTruthy();
    expect(callsTo(fetch, 'GET', DEFAULT_PATH)).toBe(1);
    expect(screen.getByText('Page 1 of 1 · 2 total')).toBeTruthy();
    const createdAt = screen.getByRole('columnheader', { name: /Created/ });
    expect(createdAt.getAttribute('aria-sort')).toBe('descending');
  });

  it('sends search, status, demo, sort and page from the URL to the API', async () => {
    params = new URLSearchParams(
      'q=acme&status=SUSPENDED&includeDemo=true&sort=aiCost&order=asc&page=2',
    );
    const path =
      '/admin/orgs?q=acme&status=SUSPENDED&includeDemo=true&sort=aiCost&order=asc&page=2&pageSize=20';
    const fetch = mockFetch([
      {
        method: 'GET',
        path,
        status: 200,
        body: orgList(45, 2, [orgItem(3, { status: 'SUSPENDED' })]),
      },
    ]);
    renderWithIntl(<AdminOrgs />);
    expect(await screen.findByText('Page 2 of 3 · 45 total')).toBeTruthy();
    expect(callsTo(fetch, 'GET', path)).toBe(1);
    expect(screen.getAllByText('Suspended').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('columnheader', { name: /AI this month/ }).getAttribute('aria-sort'),
    ).toBe('ascending');
  });

  it('updates the URL when sorting, paginating and filtering', async () => {
    mockFetch([{ method: 'GET', path: DEFAULT_PATH, status: 200, body: orgList(45) }]);
    renderWithIntl(<AdminOrgs />);
    await screen.findByRole('link', { name: 'Company 1' });

    fireEvent.click(screen.getByRole('button', { name: /Sort by Company/ }));
    expect(replace).toHaveBeenLastCalledWith('/admin/orgs?sort=name&order=asc', { scroll: false });

    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(replace).toHaveBeenLastCalledWith('/admin/orgs?page=2', { scroll: false });

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'SUSPENDED' } });
    expect(replace).toHaveBeenLastCalledWith('/admin/orgs?status=SUSPENDED', { scroll: false });

    fireEvent.click(screen.getByLabelText(/Include ephemeral demos/));
    expect(replace).toHaveBeenLastCalledWith('/admin/orgs?includeDemo=true', { scroll: false });
  });

  it('debounces the search box and resets to page 1', async () => {
    params = new URLSearchParams('page=3');
    const path = '/admin/orgs?sort=createdAt&order=desc&page=3&pageSize=20';
    mockFetch([{ method: 'GET', path, status: 200, body: orgList(80, 3) }]);
    renderWithIntl(<AdminOrgs />);
    await screen.findByRole('link', { name: 'Company 1' });
    vi.useFakeTimers();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'ac' } });
    fireEvent.change(box, { target: { value: 'acme' } });
    expect(replace).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/admin/orgs?q=acme', { scroll: false });
  });
});
