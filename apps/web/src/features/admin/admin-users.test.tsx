// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionResponse } from '@hiremind/shared';
import { adminSession, userDetail, userItem, userList } from '@/test/admin-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { AdminSessionContext } from './admin-session';
import { AdminUserDetail } from './admin-user-detail';
import { AdminUsers } from './admin-users';
import { UserSuspendDialog } from './user-suspend-dialog';

const replace = vi.fn();
const router = { replace, push: vi.fn() };
let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => params,
}));

const DEFAULT_PATH = '/admin/users?sort=createdAt&order=desc&page=1&pageSize=20';
const USER = userItem(1);
const SUSPEND = `/admin/users/${USER.id}/suspend`;
const REACTIVATE = `/admin/users/${USER.id}/reactivate`;

beforeEach(() => {
  replace.mockReset();
  params = new URLSearchParams();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function bodyOf(fetch: ReturnType<typeof mockFetch>, method: string, path: string): unknown {
  const call = fetch.mock.calls.find(
    ([input, init]) => input === `/api/v1${path}` && init?.method === method,
  );
  return JSON.parse(String(call?.[1]?.body));
}

describe('AdminUsers', () => {
  it('renders counts, rows with memberships, auth methods and the admin tag', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        path: DEFAULT_PATH,
        status: 200,
        body: userList(2, 1, [
          userItem(1),
          userItem(2, {
            isPlatformAdmin: true,
            lastActiveAt: null,
            authMethods: { password: false, providers: ['GOOGLE'] },
          }),
        ]),
      },
    ]);
    renderWithIntl(<AdminUsers />);
    expect(await screen.findByRole('link', { name: 'Person 1' })).toBeTruthy();
    expect(callsTo(fetch, 'GET', DEFAULT_PATH)).toBe(1);
    expect(screen.getByText('42')).toBeTruthy();
    const row = screen.getByRole('link', { name: 'Person 2' }).closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText('Platform admin')).toBeTruthy();
    expect(cells.getByText('Google')).toBeTruthy();
    expect(cells.getByText('Never')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Company 1' }).getAttribute('href')).toBe(
      `/admin/orgs/${USER.memberships[0]?.organization.id ?? ''}`,
    );
    expect(screen.getByRole('region', { name: 'Platform people' }).tabIndex).toBe(0);
  });

  it('sends search and filters from the URL and updates the URL on change', async () => {
    params = new URLSearchParams('q=ana&status=SUSPENDED&admin=members&includeDemo=true');
    const path =
      '/admin/users?q=ana&status=SUSPENDED&platformAdmin=false&includeDemo=true&sort=createdAt&order=desc&page=1&pageSize=20';
    const fetch = mockFetch([{ method: 'GET', path, status: 200, body: userList(0, 1, []) }]);
    renderWithIntl(<AdminUsers />);
    expect(await screen.findByText('No people match these filters.')).toBeTruthy();
    expect(callsTo(fetch, 'GET', path)).toBe(1);

    fireEvent.change(screen.getByLabelText('Admins'), { target: { value: 'admins' } });
    expect(replace).toHaveBeenLastCalledWith(
      '/admin/users?q=ana&status=SUSPENDED&admin=admins&includeDemo=true',
      { scroll: false },
    );
    fireEvent.click(screen.getByRole('button', { name: /Sort by Last active/ }));
    expect(replace).toHaveBeenLastCalledWith(
      '/admin/users?q=ana&status=SUSPENDED&admin=members&includeDemo=true&sort=lastActiveAt&order=desc',
      { scroll: false },
    );
  });
});

describe('UserSuspendDialog', () => {
  function renderDialog(mode: 'suspend' | 'reactivate' = 'suspend', onDone = vi.fn()) {
    renderWithIntl(
      <UserSuspendDialog mode={mode} open user={USER} onClose={vi.fn()} onDone={onDone} />,
    );
    return onDone;
  }

  it('requires a whitelisted reason and the email before submitting', () => {
    const fetch = mockFetch([]);
    renderDialog();
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Suspend account' });
    fireEvent.change(screen.getByLabelText('Type person-1@example.test to confirm'), {
      target: { value: 'person-1@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'too short' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: '<script>alert(1)</script> nope' },
    });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Credential stuffing reported' },
    });
    fireEvent.change(screen.getByLabelText('Type person-1@example.test to confirm'), {
      target: { value: 'someone@else.test' },
    });
    expect(submit.disabled).toBe(true);
    expect(callsTo(fetch, 'POST', SUSPEND)).toBe(0);
  });

  it('suspends with the reason and reports the updated detail', async () => {
    const detail = userDetail(
      { status: 'SUSPENDED', suspendedAt: '2026-12-03T10:00:00.000Z' },
      'Credential stuffing reported',
    );
    const fetch = mockFetch([{ method: 'POST', path: SUSPEND, status: 200, body: detail }]);
    const onDone = renderDialog();
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Credential stuffing reported' },
    });
    fireEvent.change(screen.getByLabelText('Type person-1@example.test to confirm'), {
      target: { value: 'PERSON-1@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Suspend account' }));
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    expect(bodyOf(fetch, 'POST', SUSPEND)).toEqual({ reason: 'Credential stuffing reported' });
  });

  it('explains a 409 conflict', async () => {
    mockFetch([
      { method: 'POST', path: SUSPEND, status: 409, body: { error: 'conflict', message: 'x' } },
    ]);
    renderDialog();
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Credential stuffing reported' },
    });
    fireEvent.change(screen.getByLabelText('Type person-1@example.test to confirm'), {
      target: { value: 'person-1@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Suspend account' }));
    expect(await screen.findByText(/Could not suspend/)).toBeTruthy();
  });
});

describe('AdminUserDetail', () => {
  function renderDetail(session: SessionResponse = adminSession(true)) {
    renderWithIntl(
      <AdminSessionContext value={session}>
        <AdminUserDetail userId={USER.id} />
      </AdminSessionContext>,
    );
  }

  it('shows memberships and access, and reactivates a suspended account', async () => {
    const suspended = userDetail(
      { status: 'SUSPENDED', suspendedAt: '2026-12-03T10:00:00.000Z' },
      'Credential stuffing reported',
    );
    mockFetch([
      { method: 'GET', path: `/admin/users/${USER.id}`, status: 200, body: suspended },
      { method: 'POST', path: REACTIVATE, status: 200, body: userDetail() },
    ]);
    renderDetail();
    expect(await screen.findByRole('heading', { name: 'Person 1', level: 1 })).toBeTruthy();
    expect(screen.getByText(/Credential stuffing reported/)).toBeTruthy();
    expect(screen.getByText('Password')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }));
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Owner confirmed identity' },
    });
    fireEvent.change(screen.getByLabelText('Type person-1@example.test to confirm'), {
      target: { value: 'person-1@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate account' }));
    expect(await screen.findByText(/Account reactivated/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Suspend' })).toBeTruthy();
  });

  it('does not offer suspending your own account or another platform admin', async () => {
    mockFetch([
      {
        method: 'GET',
        path: `/admin/users/${USER.id}`,
        status: 200,
        body: userDetail({ isPlatformAdmin: true }),
      },
    ]);
    renderDetail();
    expect(await screen.findByText('Admins are managed by CLI')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull();
  });
});
