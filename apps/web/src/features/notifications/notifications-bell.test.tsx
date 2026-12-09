// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@hiremind/ui';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { NotificationsBell } from './notifications-bell';
import { NOTIFICATIONS_POLL_MS, NotificationsProvider } from './notifications-provider';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    onClick,
  }: {
    href: string;
    children: unknown;
    onClick?: () => void;
  }) => (
    <a href={href} onClick={onClick}>
      {children as never}
    </a>
  ),
}));

const ORG = '00000000-0000-4000-8000-0000000000a1';
const PATH = `/orgs/${ORG}/notifications?limit=20`;
const note = (n: number, readAt: string | null = null) => ({
  id: `00000000-0000-4000-8000-00000000010${String(n)}`,
  type: 'REPORT_READY',
  params: { candidateName: `Ada ${String(n)}`, jobTitle: 'Backend' },
  entityType: 'INTERVIEW',
  entityId: `00000000-0000-4000-8000-00000000020${String(n)}`,
  readAt,
  createdAt: '2026-12-09T10:00:00.000Z',
});

function setup() {
  return renderWithIntl(
    <ToastProvider dismissLabel="Dismiss">
      <NotificationsProvider orgId={ORG}>
        <NotificationsBell />
      </NotificationsProvider>
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('NotificationsBell', () => {
  it('shows the unread badge, opens with aria-expanded and closes with Escape', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: { items: [note(1)], nextCursor: null, unreadCount: 1 },
      },
    ]);
    setup();
    const button = await screen.findByRole('button', { name: /Notifications, 1 unread/ });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(await screen.findByText('Report ready for Ada 1 (Backend)')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('marks everything as read', async () => {
    const fetchFn = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: { items: [note(1), note(2)], nextCursor: null, unreadCount: 2 },
      },
      {
        method: 'POST',
        path: `/orgs/${ORG}/notifications/read-all`,
        status: 200,
        body: { unreadCount: 0 },
      },
    ]);
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Notifications, 2 unread/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => {
      expect(callsTo(fetchFn, 'POST', `/orgs/${ORG}/notifications/read-all`)).toBe(1);
    });
    expect(screen.queryByRole('button', { name: /unread/ })).toBeNull();
  });

  it('renders the empty state', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: { items: [], nextCursor: null } }]);
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText(/all caught up/)).toBeTruthy();
  });

  it('hides itself quietly and stops polling when the endpoint answers 404', async () => {
    const fetchFn = mockFetch([
      { method: 'GET', path: PATH, status: 404, body: { error: 'not_found', message: 'x' } },
    ]);
    setup();
    await waitFor(() => {
      expect(callsTo(fetchFn, 'GET', PATH)).toBe(1);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATIONS_POLL_MS * 3);
    });
    expect(callsTo(fetchFn, 'GET', PATH)).toBe(1);
    expect(screen.queryByTestId('notifications-bell')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('polls every 25 s and toasts a new unread notification while the panel is closed', async () => {
    const fetchFn = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: { items: [note(1, '2026-12-09T10:00:01.000Z')], nextCursor: null, unreadCount: 0 },
      },
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: {
          items: [note(2), note(1, '2026-12-09T10:00:01.000Z')],
          nextCursor: null,
          unreadCount: 1,
        },
      },
    ]);
    setup();
    await waitFor(() => {
      expect(callsTo(fetchFn, 'GET', PATH)).toBe(1);
    });
    expect(screen.queryByText('Report ready for Ada 2 (Backend)')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATIONS_POLL_MS + 100);
    });
    expect(callsTo(fetchFn, 'GET', PATH)).toBe(2);
    expect(await screen.findByText('Report ready for Ada 2 (Backend)')).toBeTruthy();
  });
});
