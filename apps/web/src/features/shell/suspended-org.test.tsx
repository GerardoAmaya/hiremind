// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import type { SessionResponse } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ORG_SUSPENDED_EVENT } from '@/lib/api/errors';
import { mockFetch, renderWithIntl } from '@/test/render';
import { AppShell } from './app-shell';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/app/jobs' }));

function session(status?: 'ACTIVE' | 'SUSPENDED'): SessionResponse {
  return {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'o@acme.test',
      name: 'Olga',
      locale: 'en',
    },
    organization: {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Acme',
      slug: 'acme',
      ...(status ? { status } : {}),
    },
    role: 'OWNER',
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('suspended organization', () => {
  it('shows a full-page state when the session says SUSPENDED', async () => {
    mockFetch([{ method: 'GET', path: '/auth/me', status: 200, body: session('SUSPENDED') }]);
    renderWithIntl(
      <AppShell>
        <p>console content</p>
      </AppShell>,
    );
    expect(await screen.findByRole('heading', { name: 'Acme is suspended' })).toBeTruthy();
    expect(screen.queryByText('console content')).toBeNull();
    expect(screen.getByRole('button', { name: 'Log out' })).toBeTruthy();
  });

  it('switches to the suspended state when any route answers org_suspended mid-session', async () => {
    mockFetch([{ method: 'GET', path: '/auth/me', status: 200, body: session() }]);
    renderWithIntl(
      <AppShell>
        <p>console content</p>
      </AppShell>,
    );
    expect(await screen.findByText('console content')).toBeTruthy();
    act(() => {
      window.dispatchEvent(new Event(ORG_SUSPENDED_EVENT));
    });
    expect(screen.getByRole('heading', { name: 'Acme is suspended' })).toBeTruthy();
    expect(screen.queryByText('console content')).toBeNull();
  });
});
