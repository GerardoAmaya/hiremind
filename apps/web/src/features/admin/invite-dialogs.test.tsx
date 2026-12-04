// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformInvitation, PlatformOrgDetail } from '@hiremind/shared';
import { AID, orgDetail, orgList } from '@/test/admin-fixtures';
import { orgListQuery } from '@/lib/api/admin';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { PLATFORM_PAGE_SIZE_MAX } from '@hiremind/shared';
import { CreateOrgDialog, InvitePersonDialog } from './invite-dialogs';
import { PendingInvitations } from './pending-invitations';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ORG = orgDetail().organization;
const INVITE_PATH = `/admin/orgs/${ORG.id}/invitations`;

function invitation(patch: Partial<PlatformInvitation> = {}): PlatformInvitation {
  return {
    id: AID(900),
    email: 'ana@acme.test',
    role: 'OWNER',
    createdAt: '2026-11-20T10:00:00.000Z',
    expiresAt: '2026-11-27T10:00:00.000Z',
    status: 'PENDING',
    ...patch,
  };
}

function withInvites(invites: PlatformInvitation[], patch = {}): PlatformOrgDetail {
  return { ...orgDetail(patch), pendingInvitations: invites };
}

function bodyOf(fetch: ReturnType<typeof mockFetch>, path: string): unknown {
  const call = fetch.mock.calls.find(
    ([input, init]) => input === `/api/v1${path}` && init?.method === 'POST',
  );
  return JSON.parse(String(call?.[1]?.body));
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('CreateOrgDialog', () => {
  it('validates before calling the API', () => {
    const fetch = mockFetch([]);
    renderWithIntl(<CreateOrgDialog open onClose={vi.fn()} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create and invite' }));
    expect(screen.getByText('Use between 2 and 100 characters.')).toBeTruthy();
    expect(screen.getByText('Write the person’s name.')).toBeTruthy();
    expect(screen.getByText('Write a valid email.')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('creates the company with the owner invitation and hands back the detail', async () => {
    const detail = withInvites([invitation()]);
    const fetch = mockFetch([{ method: 'POST', path: '/admin/orgs', status: 201, body: detail }]);
    const onDone = vi.fn();
    renderWithIntl(<CreateOrgDialog open onClose={vi.fn()} onDone={onDone} />);
    expect(screen.getByRole('dialog', { name: 'New company' })).toBeTruthy();
    fill('Company name', '  Acme Labs ');
    fill('Name', 'Ana Owner');
    fill('Email', 'Ana@Acme.test');
    fireEvent.change(screen.getByLabelText('Email language'), { target: { value: 'en' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and invite' }));
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(detail);
    });
    expect(bodyOf(fetch, '/admin/orgs')).toEqual({
      organizationName: 'Acme Labs',
      owner: { name: 'Ana Owner', email: 'ana@acme.test', locale: 'en' },
    });
  });

  it('shows the API error and keeps the dialog open', async () => {
    mockFetch([
      {
        method: 'POST',
        path: '/admin/orgs',
        status: 409,
        body: { error: 'conflict', message: 'x' },
      },
    ]);
    const onDone = vi.fn();
    renderWithIntl(<CreateOrgDialog open onClose={vi.fn()} onDone={onDone} />);
    fill('Company name', 'Acme');
    fill('Name', 'Ana Owner');
    fill('Email', 'ana@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'Create and invite' }));
    expect(
      await screen.findByText('Could not create it: check the data and try again.'),
    ).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('InvitePersonDialog', () => {
  it('lets the platform admin pick the company when none is fixed', async () => {
    const listPath = `/admin/orgs${orgListQuery({
      status: 'ACTIVE',
      sort: 'name',
      order: 'asc',
      pageSize: PLATFORM_PAGE_SIZE_MAX,
    })}`;
    const detail = withInvites([invitation({ role: 'RECRUITER', email: 'leo@acme.test' })]);
    const fetch = mockFetch([
      { method: 'GET', path: listPath, status: 200, body: orgList(1, 1, [ORG]) },
      { method: 'POST', path: INVITE_PATH, status: 201, body: detail },
    ]);
    const onDone = vi.fn();
    renderWithIntl(<InvitePersonDialog open org={null} onClose={vi.fn()} onDone={onDone} />);
    fill('Name', 'Leo');
    fill('Email', 'leo@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));
    expect(callsTo(fetch, 'POST', INVITE_PATH)).toBe(0);
    await screen.findByRole('option', { name: ORG.name });
    fireEvent.change(screen.getByLabelText('Company'), { target: { value: ORG.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(detail, 'leo@acme.test');
    });
  });

  it('sends the invitation with the chosen role', async () => {
    const detail = withInvites([invitation({ role: 'RECRUITER', email: 'leo@acme.test' })]);
    const fetch = mockFetch([{ method: 'POST', path: INVITE_PATH, status: 201, body: detail }]);
    const onDone = vi.fn();
    renderWithIntl(<InvitePersonDialog open org={ORG} onClose={vi.fn()} onDone={onDone} />);
    expect(screen.getByRole('dialog', { name: `Invite to ${ORG.name}` })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));
    expect(fetch).not.toHaveBeenCalled();
    fill('Name', 'Leo');
    fill('Email', 'leo@acme.test');
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'OWNER' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(detail, 'leo@acme.test');
    });
    expect(bodyOf(fetch, INVITE_PATH)).toEqual({
      name: 'Leo',
      email: 'leo@acme.test',
      locale: 'es',
      role: 'OWNER',
    });
  });

  it('explains a conflict (already a member)', async () => {
    mockFetch([
      { method: 'POST', path: INVITE_PATH, status: 409, body: { error: 'conflict', message: 'x' } },
    ]);
    renderWithIntl(<InvitePersonDialog open org={ORG} onClose={vi.fn()} onDone={vi.fn()} />);
    fill('Name', 'Leo');
    fill('Email', 'leo@acme.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));
    expect(
      await screen.findByText(
        'Could not invite: they are already a member or the company is suspended.',
      ),
    ).toBeTruthy();
  });
});

describe('PendingInvitations', () => {
  it('lists pending and expired invitations and resends with the same email and role', async () => {
    const pending = invitation();
    const expired = invitation({
      id: AID(901),
      email: 'old@acme.test',
      role: 'RECRUITER',
      status: 'EXPIRED',
    });
    const next = withInvites([invitation({ id: AID(902), email: 'old@acme.test' }), pending]);
    const fetch = mockFetch([{ method: 'POST', path: INVITE_PATH, status: 201, body: next }]);
    const onChange = vi.fn();
    renderWithIntl(
      <PendingInvitations detail={withInvites([pending, expired])} onChange={onChange} />,
    );
    expect(screen.getByRole('heading', { name: 'Pending invitations' })).toBeTruthy();
    expect(screen.getByText('ana@acme.test')).toBeTruthy();
    expect(screen.getByText('Expired')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resend the invitation to old@acme.test' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(next);
    });
    expect(bodyOf(fetch, INVITE_PATH)).toEqual({
      email: 'old@acme.test',
      role: 'RECRUITER',
      locale: 'en',
    });
    expect(
      screen.getByText('Invitation resent to old@acme.test. The previous link no longer works.'),
    ).toBeTruthy();
  });

  it('opens the invite dialog and shows the empty state', () => {
    mockFetch([]);
    renderWithIntl(<PendingInvitations detail={withInvites([])} onChange={vi.fn()} />);
    expect(screen.getByText('No pending invitations.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '+ Invite person' }));
    expect(screen.getByRole('dialog', { name: `Invite to ${ORG.name}` })).toBeTruthy();
  });

  it('blocks invitations into demo and suspended companies', () => {
    const fetch = mockFetch([]);
    renderWithIntl(
      <PendingInvitations
        detail={withInvites([invitation()], { isDemo: true })}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText('Demos do not take invitations')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Invite person/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Resend/ })).toBeNull();
    cleanup();
    renderWithIntl(
      <PendingInvitations
        detail={withInvites([], { status: 'SUSPENDED', suspendedAt: '2026-11-02T10:00:00.000Z' })}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText('Reactivate it to invite')).toBeTruthy();
    expect(callsTo(fetch, 'POST', INVITE_PATH)).toBe(0);
  });
});
