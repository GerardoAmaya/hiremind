// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { DemoStartResponse } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { DemoLauncher } from './demo-launcher';
import { FlowTimeline } from './flow-timeline';
import { SampleReplay } from './sample-replay';

const push = vi.fn();
const router = { push, replace: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const ORG = '22222222-2222-4222-8222-222222222222';
const EXPIRES = '2026-12-04T12:00:00.000Z';

const START: DemoStartResponse = {
  session: {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'demo@techteam.test',
      name: 'Demo',
      locale: 'en',
    },
    organization: {
      id: ORG,
      name: 'TechTeam Solutions',
      slug: 'techteam-x',
      demo: { expiresAt: EXPIRES },
    },
    role: 'OWNER',
  },
  demo: {
    organizationId: ORG,
    expiresAt: EXPIRES,
    locale: 'en',
    sampleInterviewId: '33333333-3333-4333-8333-333333333333',
    sampleJobId: '44444444-4444-4444-8444-444444444444',
    liveRound: {
      limitSeconds: 180,
      remaining: 1,
      interviewId: '55555555-5555-4555-8555-555555555555',
    },
    flags: {
      aiMode: 'fixture',
      emailsDisabled: true,
      githubDisabled: true,
      externalInvitesDisabled: true,
      uploadMaxBytes: 1048576,
    },
  },
  liveRoundLink: { candidatePath: `/i/${'a'.repeat(43)}`, expiresAt: EXPIRES },
};

beforeEach(() => {
  push.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function bodyOf(fetch: ReturnType<typeof mockFetch>): unknown {
  const call = fetch.mock.calls.find(([input]) => input === '/api/v1/demo/start');
  return JSON.parse(String(call?.[1]?.body));
}

describe('DemoLauncher', () => {
  it('starts the demo in the visitor locale and enters the console', async () => {
    const fetch = mockFetch([{ method: 'POST', path: '/demo/start', status: 201, body: START }]);
    renderWithIntl(<DemoLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Try the demo (2 min)' }));
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/app');
    });
    expect(bodyOf(fetch)).toEqual({ locale: 'en' });
    expect(callsTo(fetch, 'POST', '/demo/start')).toBe(1);
  });

  it.each([
    [429, 'demo_quota_exceeded', "You've used today's demos from this network."],
    [429, 'rate_limited', 'Too many attempts in a row.'],
    [503, 'demo_capacity_reached', 'The demo is full for today.'],
    [404, 'not_found', 'The live demo is off right now.'],
  ])('explains %s %s and offers the prerecorded sample', async (status, error, title) => {
    mockFetch([{ method: 'POST', path: '/demo/start', status, body: { error, message: 'x' } }]);
    renderWithIntl(<DemoLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Try the demo (2 min)' }));
    expect(await screen.findByText(title)).toBeTruthy();
    const fallback = screen.getByRole('link', { name: 'Watch the prerecorded sample interview' });
    expect(fallback.getAttribute('href')).toBe('#sample');
    expect(push).not.toHaveBeenCalled();
    // Cuota o capacidad: no se invita a reintentar enseguida.
    expect(screen.getByRole('button', { name: 'Try the demo (2 min)' })).toBeTruthy();
  });

  it('offers a retry on a network failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    renderWithIntl(<DemoLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Try the demo (2 min)' }));
    expect(await screen.findByText("We couldn't create your demo.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry the demo' })).toBeTruthy();
  });

  it('starts the sample replay from the fallback link', async () => {
    mockFetch([
      {
        method: 'POST',
        path: '/demo/start',
        status: 503,
        body: { error: 'demo_capacity_reached', message: 'x' },
      },
    ]);
    renderWithIntl(
      <>
        <DemoLauncher />
        <SampleReplay />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try the demo (2 min)' }));
    fireEvent.click(
      await screen.findByRole('link', { name: 'Watch the prerecorded sample interview' }),
    );
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(screen.getByText(/Playing/)).toBeTruthy();
  });
});

describe('FlowTimeline', () => {
  it('is a keyboard-operable tablist with the five stages', () => {
    renderWithIntl(<FlowTimeline />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(5);
    const first = screen.getByRole('tab', { name: /Behavioral voice round/ });
    expect(first.getAttribute('aria-selected')).toBe('true');
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = screen.getByRole('tab', { name: /1-hour challenge/ });
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(second);
    expect(screen.getByRole('tabpanel', { name: /1-hour challenge/ })).toBeTruthy();
    fireEvent.keyDown(second, { key: 'End' });
    expect(
      screen.getByRole('tab', { name: /Report with verdict/ }).getAttribute('aria-selected'),
    ).toBe('true');
  });
});

describe('FlowTimeline roles', () => {
  it('switches the challenge, grading, defense and report to the chosen role', () => {
    renderWithIntl(<FlowTimeline />);
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: /QA/ }));
    });
    const challenge = screen.getByRole('tab', { name: /Bug hunt · 1 hour/ });
    expect(challenge.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Report every bug with steps to reproduce')).toBeTruthy();
    fireEvent.keyDown(challenge, { key: 'End' });
    expect(screen.getByText('BUG-2 · step 2')).toBeTruthy();
    expect(screen.getByText('78')).toBeTruthy();
  });

  it.each(['es', 'en'] as const)('renders every stage of all six roles in %s', (locale) => {
    renderWithIntl(<FlowTimeline />, locale);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(6);
    for (const radio of radios) {
      act(() => {
        fireEvent.click(radio);
      });
      for (const tab of screen.getAllByRole('tab')) {
        act(() => {
          fireEvent.click(tab);
        });
        expect(screen.getByRole('tabpanel')).toBeTruthy();
      }
    }
  });
});

describe('SampleReplay', () => {
  it('steps through the prerecorded interview to the verdict', () => {
    renderWithIntl(<SampleReplay />);
    const next = screen.getByRole('button', { name: 'Next' });
    for (let i = 0; i < 8; i++) {
      act(() => {
        fireEvent.click(next);
      });
    }
    expect(screen.getByText('✓ Hire')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replay' })).toBeTruthy();
  });
});
