// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminSession } from '@/test/admin-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { AdminShell } from './admin-shell';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin' }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function adminCalls(fetch: ReturnType<typeof mockFetch>): number {
  return fetch.mock.calls.filter(([input]) => String(input).startsWith('/api/v1/admin')).length;
}

describe('AdminShell guard', () => {
  it('shows a plain 404 to a regular member and never calls admin endpoints', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: '/auth/me', status: 200, body: adminSession(false) },
    ]);
    renderWithIntl(
      <AdminShell>
        <p>secret panel</p>
      </AdminShell>,
    );
    expect(await screen.findByRole('heading', { name: "We couldn't find this page" })).toBeTruthy();
    expect(screen.queryByText('secret panel')).toBeNull();
    expect(screen.queryByText(/Super admin/)).toBeNull();
    expect(adminCalls(fetch)).toBe(0);
  });

  it('shows the same 404 when there is no valid session', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/auth/me',
        status: 401,
        body: { error: 'unauthorized', message: 'x' },
      },
      { method: 'POST', path: '/auth/refresh', status: 401 },
    ]);
    renderWithIntl(
      <AdminShell>
        <p>secret panel</p>
      </AdminShell>,
    );
    expect(await screen.findByRole('heading', { name: "We couldn't find this page" })).toBeTruthy();
    expect(screen.queryByText('secret panel')).toBeNull();
    // No manda al login: no revela que /admin existe.
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('renders the panel frame for a platform admin', async () => {
    mockFetch([{ method: 'GET', path: '/auth/me', status: 200, body: adminSession(true) }]);
    renderWithIntl(
      <AdminShell>
        <p>secret panel</p>
      </AdminShell>,
    );
    expect(await screen.findByText('secret panel')).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Panel sections' });
    expect(nav.getAttribute('data-tour')).toBe('nav');
    expect(screen.getByRole('link', { name: /Overview/ }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.getByRole('button', { name: /Take the tour: Platform overview/ })).toBeTruthy();
    // Salida visible del panel y la nueva sección de gasto de IA.
    expect(
      screen.getByRole('link', { name: /Back to the company console/ }).getAttribute('href'),
    ).toBe('/app');
    expect(screen.getByRole('link', { name: /AI spend/ }).getAttribute('href')).toBe(
      '/admin/ai-spend',
    );
  });
});
