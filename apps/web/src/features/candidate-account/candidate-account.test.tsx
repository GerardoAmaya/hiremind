// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CandidateApplication, CandidateProfileProposal } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplyPanel } from '@/features/careers/apply-panel';
import { resetCandidateSession } from '@/lib/candidate/session';
import type { ProfileFormState } from '@/lib/candidate/profile-form';
import { UUID } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { ApplicationsList } from './applications-list';
import { CandidateMenu } from './candidate-menu';
import { ImportReview } from './import-review';

const router = { replace: vi.fn(), push: vi.fn() };
let pathname = '/careers/acme-1a2b3c/job';
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

const JOB = UUID(1);
const SESSION = {
  account: {
    id: UUID(9),
    email: 'ana@example.test',
    name: 'Ana Pérez',
    locale: 'en',
    hasCv: true,
  },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  resetCandidateSession();
  router.replace.mockReset();
  pathname = '/careers/acme-1a2b3c/job';
});

function renderPanel(accountHint: boolean) {
  return renderWithIntl(
    <ApplyPanel
      slug="acme-1a2b3c"
      jobId={JOB}
      jobTitle="Backend engineer"
      orgName="Acme"
      consentVersion="careers-2026-12"
      accountHint={accountHint}
    />,
  );
}

const application = (status: CandidateApplication['status']): CandidateApplication => ({
  id: UUID(20),
  status,
  jobTitle: 'Backend engineer',
  organizationName: 'Acme',
  organizationSlug: 'acme-1a2b3c',
  jobId: JOB,
  submittedAt: '2026-12-01T10:00:00.000Z',
});

describe('ApplyPanel with a candidate account', () => {
  it('keeps the guest form and never asks for a session without the hint', () => {
    const fetchMock = mockFetch([]);
    renderPanel(false);
    expect(screen.getByRole('button', { name: /send application/i })).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Sign in and apply with your profile' });
    expect(link.getAttribute('href')).toBe(
      `/candidate/sign-in?returnTo=${encodeURIComponent(`/careers/acme-1a2b3c/${JOB}`)}`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('applies in one click with the profile and asks for consent first', async () => {
    const fetchMock = mockFetch([
      { method: 'GET', path: '/candidate-auth/me', status: 200, body: SESSION },
      {
        method: 'POST',
        path: `/careers/acme-1a2b3c/jobs/${JOB}/applications/account`,
        status: 201,
        body: { status: 'submitted', application: application('SUBMITTED') },
      },
    ]);
    renderPanel(true);
    const form = await screen.findByTestId('account-apply');
    expect(within(form).getByText('ana@example.test')).toBeTruthy();
    const submit = within(form).getByRole('button', { name: /apply with my profile/i });
    fireEvent.click(submit);
    expect(await screen.findByText(/We need your permission/i)).toBeTruthy();
    expect(
      callsTo(fetchMock, 'POST', `/careers/acme-1a2b3c/jobs/${JOB}/applications/account`),
    ).toBe(0);

    fireEvent.click(screen.getByLabelText(/I agree that Acme and HireMind/));
    fireEvent.change(screen.getByLabelText(/Why you/i), { target: { value: 'I love APIs' } });
    fireEvent.click(submit);
    expect(await screen.findByText('Application sent')).toBeTruthy();
    const call = fetchMock.mock.calls.find(([input]) => input.includes('/applications/account'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      consent: true,
      consentVersion: 'careers-2026-12',
      locale: 'en',
      motivation: 'I love APIs',
    });
  });

  it('explains a duplicate application and lets the person apply as a guest', async () => {
    mockFetch([
      { method: 'GET', path: '/candidate-auth/me', status: 200, body: SESSION },
      {
        method: 'POST',
        path: `/careers/acme-1a2b3c/jobs/${JOB}/applications/account`,
        status: 409,
        body: { error: 'conflict', message: 'You already applied to this job' },
      },
    ]);
    renderPanel(true);
    await screen.findByTestId('account-apply');
    fireEvent.click(screen.getByRole('button', { name: 'Apply without an account' }));
    expect(screen.getByRole('button', { name: /send application/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply with my profile' }));
    fireEvent.click(screen.getByLabelText(/I agree that Acme and HireMind/));
    fireEvent.click(screen.getByRole('button', { name: /apply with my profile/i }));
    expect(await screen.findByText('You already applied to this opening')).toBeTruthy();
  });

  it('blocks one-click apply until the profile has a CV', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate-auth/me',
        status: 200,
        body: { account: { ...SESSION.account, hasCv: false } },
      },
    ]);
    renderPanel(true);
    const form = await screen.findByTestId('account-apply');
    expect(within(form).getByText('Your profile has no CV.')).toBeTruthy();
    const submit = within(form).getByRole('button', { name: /apply with my profile/i });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
  });

  it('falls back to the guest form when the session is gone', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate-auth/me',
        status: 401,
        body: { error: 'unauthorized', message: 'x' },
      },
      {
        method: 'POST',
        path: '/candidate-auth/refresh',
        status: 401,
        body: { error: 'unauthorized', message: 'x' },
      },
    ]);
    renderPanel(true);
    expect(await screen.findByRole('button', { name: /send application/i })).toBeTruthy();
  });
});

describe('CandidateMenu', () => {
  it('offers sign in back to the current job without a session', () => {
    pathname = '/careers/acme-1a2b3c/job';
    renderWithIntl(<CandidateMenu hint={false} />);
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/candidate/sign-in?returnTo=%2Fcareers%2Facme-1a2b3c%2Fjob',
    );
  });

  it('shows the account menu with a session and signs out', async () => {
    const fetchMock = mockFetch([
      { method: 'GET', path: '/candidate-auth/me', status: 200, body: SESSION },
      { method: 'POST', path: '/candidate-auth/logout', status: 204 },
    ]);
    renderWithIntl(<CandidateMenu hint />);
    const button = await screen.findByRole('button', { name: /Ana\s*account menu/ });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('link', { name: 'My applications' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Sign in' })).toBeTruthy();
    expect(callsTo(fetchMock, 'POST', '/candidate-auth/logout')).toBe(1);
  });
});

describe('ImportReview', () => {
  const form: ProfileFormState = {
    name: 'Ana Pérez',
    headline: '',
    location: 'San Salvador',
    phone: '',
    summary: '',
    links: [],
    languages: [],
    locale: 'en',
  };
  const proposal: CandidateProfileProposal = {
    name: 'Ana Pérez',
    headline: 'Backend developer',
    summary: null,
    location: 'Santa Ana',
    phone: null,
    links: ['https://github.com/ana'],
    languages: [],
    promptRef: 'candidate-account-profile@1',
  };

  it('preselects only changed fields and hands back the edited values', () => {
    const onApply = vi.fn();
    renderWithIntl(
      <ImportReview
        fileName="linkedin.pdf"
        form={form}
        proposal={proposal}
        hasCv={false}
        onApply={onApply}
        onDiscard={vi.fn()}
      />,
    );
    const checkbox = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
    expect(checkbox('Full name').checked).toBe(false);
    expect(checkbox('Headline').checked).toBe(true);
    expect(checkbox('Summary').disabled).toBe(true);
    expect(checkbox('Also use this PDF as my CV').checked).toBe(true);

    fireEvent.change(screen.getByLabelText('Proposal for Headline'), {
      target: { value: 'Backend developer (Node)' },
    });
    fireEvent.click(checkbox('Location'));
    fireEvent.click(screen.getByRole('button', { name: /move to the form/i }));
    const [drafts, selected, useAsCv] = onApply.mock.calls[0] as [
      Record<string, unknown>,
      Set<string>,
      boolean,
    ];
    expect(drafts.headline).toBe('Backend developer (Node)');
    expect(drafts.links).toEqual(['https://github.com/ana']);
    expect([...selected].sort()).toEqual(['headline', 'links']);
    expect(useAsCv).toBe(true);
  });
});

describe('ApplicationsList', () => {
  it('shows only the status and the invite hint', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED')] },
      },
    ]);
    renderWithIntl(<ApplicationsList />);
    expect(await screen.findByText('Backend engineer')).toBeTruthy();
    expect(screen.getByText('Invited')).toBeTruthy();
    expect(screen.getByText(/We emailed you the invitation/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /View opening/ }).getAttribute('href')).toBe(
      `/careers/acme-1a2b3c/${JOB}`,
    );
  });

  it('asks before deleting the data at one company', async () => {
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('IN_REVIEW')] },
      },
      {
        method: 'POST',
        path: `/candidate-account/applications/${UUID(20)}/delete-data`,
        status: 202,
        body: { status: 'deletion_scheduled' },
      },
    ]);
    renderWithIntl(<ApplicationsList />);
    fireEvent.click(await screen.findByRole('button', { name: /Delete my data at this company/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete data' }));
    await waitFor(() => {
      expect(screen.getByText(/We requested the deletion of your data at Acme/)).toBeTruthy();
    });
    expect(
      callsTo(fetchMock, 'POST', `/candidate-account/applications/${UUID(20)}/delete-data`),
    ).toBe(1);
    expect(screen.queryByText('Backend engineer')).toBeNull();
  });
});
