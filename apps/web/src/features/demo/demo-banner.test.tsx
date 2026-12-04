// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { DemoSessionInfo } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { DemoBanner } from './demo-banner';
import { DemoProvider } from './demo-context';

const ORG = '22222222-2222-4222-8222-222222222222';
const SAMPLE = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-04T10:00:00.000Z');
const EXPIRES = '2026-12-04T11:42:05.000Z';
const TOKEN = 'a'.repeat(43);

function info(remaining: number): DemoSessionInfo {
  return {
    organizationId: ORG,
    expiresAt: EXPIRES,
    locale: 'en',
    sampleInterviewId: SAMPLE,
    sampleJobId: '44444444-4444-4444-8444-444444444444',
    liveRound: {
      limitSeconds: 180,
      remaining,
      interviewId: '55555555-5555-4555-8555-555555555555',
    },
    flags: {
      aiMode: 'fixture',
      emailsDisabled: true,
      githubDisabled: true,
      externalInvitesDisabled: true,
      uploadMaxBytes: 1048576,
    },
  };
}

function renderBanner(expiresAt = EXPIRES) {
  return renderWithIntl(
    <DemoProvider expiresAt={expiresAt}>
      <DemoBanner organizationId={ORG} />
    </DemoProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DemoBanner', () => {
  it('counts down to expiresAt and shows the remaining live rounds', async () => {
    mockFetch([{ method: 'GET', path: '/demo/session', status: 200, body: info(1) }]);
    renderBanner();
    expect(screen.getByRole('timer', { name: 'Demo time left' }).textContent).toBe('1:42:05');
    expect(await screen.findByText('1 of 1')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole('timer').textContent).toBe('1:42:00');
    expect(screen.getByRole('button', { name: 'Live round (3 min)' })).toBeTruthy();
  });

  it('opens the live round in a new tab with the rotated candidate link', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: '/demo/session', status: 200, body: info(1) },
      {
        method: 'POST',
        path: '/demo/live-round/link',
        status: 200,
        body: { candidatePath: `/i/${TOKEN}`, expiresAt: EXPIRES },
      },
    ]);
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderBanner();
    await screen.findByText('1 of 1');
    fireEvent.click(screen.getByRole('button', { name: 'Live round (3 min)' }));
    await waitFor(() => {
      expect(tab.location.href).toBe(`/i/${TOKEN}`);
    });
    expect(open).toHaveBeenCalledWith('about:blank', '_blank');
    expect(tab.opener).toBeNull();
    expect(callsTo(fetch, 'POST', '/demo/live-round/link')).toBe(1);
  });

  it('switches to the prerecorded sample once the live round is used', async () => {
    mockFetch([
      { method: 'GET', path: '/demo/session', status: 200, body: info(1) },
      {
        method: 'POST',
        path: '/demo/live-round/link',
        status: 409,
        body: { error: 'demo_live_round_used', message: 'used' },
      },
    ]);
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderBanner();
    await screen.findByText('1 of 1');
    fireEvent.click(screen.getByRole('button', { name: 'Live round (3 min)' }));
    expect(await screen.findByText(/You already used your live round/)).toBeTruthy();
    expect(tab.close).toHaveBeenCalled();
    expect(screen.getByText('0 of 1')).toBeTruthy();
    const links = screen.getAllByRole('link', { name: 'Watch the sample recording' });
    expect(links[0]?.getAttribute('href')).toBe(`/app/interviews/${SAMPLE}#behavioral-round`);
    expect(screen.queryByRole('button', { name: /Live round/ })).toBeNull();
  });

  it('shows the sample CTA directly when no rounds remain', async () => {
    mockFetch([{ method: 'GET', path: '/demo/session', status: 200, body: info(0) }]);
    renderBanner();
    expect(await screen.findByRole('link', { name: 'Watch the sample recording' })).toBeTruthy();
  });

  it('explains that the demo expired', () => {
    mockFetch([{ method: 'GET', path: '/demo/session', status: 401 }]);
    renderBanner('2026-12-04T09:59:00.000Z');
    expect(screen.getByRole('timer').textContent).toBe('00:00');
    expect(screen.getByText(/The demo expired/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to home' }).getAttribute('href')).toBe('/');
  });

  it('collapses to a pill and remembers it for the session', async () => {
    mockFetch([{ method: 'GET', path: '/demo/session', status: 200, body: info(1) }]);
    const view = renderBanner();
    await screen.findByText('1 of 1');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(screen.queryByRole('region', { name: 'HireMind demo' })).toBeNull();
    expect(screen.getByRole('button', { name: /Show the demo banner/ })).toBeTruthy();
    view.unmount();
    renderBanner();
    expect(screen.getByRole('button', { name: /Show the demo banner/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Show the demo banner/ }));
    expect(screen.getByRole('region', { name: 'HireMind demo' })).toBeTruthy();
  });
});
