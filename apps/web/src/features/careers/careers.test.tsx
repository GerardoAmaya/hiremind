// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Application, SessionResponse } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/features/shell/session-context';
import { ORG, UUID } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { ApplicationLinkAction } from './application-link-action';
import { ApplicationsInbox } from './applications-inbox';
import { ApplyPanel } from './apply-panel';

const upload = vi.hoisted(() => vi.fn());
vi.mock('@/lib/careers/upload', () => ({ uploadApplication: upload }));

const router = { replace: vi.fn(), push: vi.fn() };
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/app/applications',
  useSearchParams: () => search,
}));

const JOB = UUID(1);
const TOKEN = 'T'.repeat(43);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  upload.mockReset();
  router.replace.mockReset();
  search = new URLSearchParams();
});

function renderPanel() {
  return renderWithIntl(
    <ApplyPanel
      slug="acme-1a2b3c"
      jobId={JOB}
      jobTitle="Backend engineer"
      orgName="Acme"
      consentVersion="careers-2026-12"
    />,
  );
}

const pdf = () => new File(['%PDF-1.7 test'], 'cv.pdf', { type: 'application/pdf' });
// FileList mínimo: FileDrop usa files.item(0).
const fileList = (file: File) => ({ 0: file, length: 1, item: () => file });

async function fillValid() {
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Ana Pérez' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Ana@Example.com' } });
  fireEvent.change(screen.getByLabelText('CV as PDF'), { target: { files: fileList(pdf()) } });
  await screen.findByText('cv.pdf');
  fireEvent.click(screen.getByLabelText(/I agree that Acme and HireMind/));
}

describe('ApplyPanel', () => {
  it('validates inline before sending and focuses the first invalid field', async () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Send application' }));
    expect(await screen.findByText('Enter your name (at least 2 characters).')).toBeTruthy();
    expect(screen.getByText('Enter a valid email.')).toBeTruthy();
    expect(screen.getByText('Attach your CV as a PDF.')).toBeTruthy();
    expect(screen.getByText('We need your permission to process your data.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Full name'));
    expect(upload).not.toHaveBeenCalled();
  });

  it('rejects a file that is not really a PDF before uploading it', async () => {
    renderPanel();
    const fake = new File(['MZ binary'], 'cv.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('CV as PDF'), { target: { files: fileList(fake) } });
    expect(await screen.findByText("The file isn't a valid PDF.")).toBeTruthy();
  });

  it('ends in "check your email" after a successful upload', async () => {
    upload.mockResolvedValue({ ok: true });
    renderPanel();
    await fillValid();
    fireEvent.click(screen.getByRole('button', { name: 'Send application' }));
    const heading = await screen.findByRole('heading', { name: 'Check your email' });
    expect(screen.getByText('ana@example.com')).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    const [slug, jobId, payload] = upload.mock.calls[0] as [
      string,
      string,
      { consentVersion: string },
    ];
    expect([slug, jobId, payload.consentVersion]).toEqual(['acme-1a2b3c', JOB, 'careers-2026-12']);
  });

  it('explains a failure and keeps the form', async () => {
    upload.mockResolvedValue({ ok: false, reason: 'rate' });
    renderPanel();
    await fillValid();
    fireEvent.click(screen.getByRole('button', { name: 'Send application' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Too many attempts');
    expect(screen.getByLabelText('Full name')).toBeTruthy();
  });
});

describe('ApplicationLinkAction', () => {
  it('confirms only after a click and strips the token from the address bar', async () => {
    window.history.replaceState(null, '', `/careers/confirm#${TOKEN}`);
    const fetch = mockFetch([
      {
        method: 'POST',
        path: '/careers/applications/confirm',
        status: 200,
        body: { status: 'confirmed', organizationName: 'Acme', jobTitle: 'Backend engineer' },
      },
    ]);
    renderWithIntl(<ApplicationLinkAction action="confirm" />);
    const button = await screen.findByRole('button', { name: 'Confirm application' });
    expect(window.location.hash).toBe('');
    expect(callsTo(fetch, 'POST', '/careers/applications/confirm')).toBe(0);
    fireEvent.click(button);
    expect(await screen.findByRole('heading', { name: 'Application confirmed' })).toBeTruthy();
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({ token: TOKEN });
  });

  it('shows the invalid-link state for a used or expired token', async () => {
    window.history.replaceState(null, '', `/careers/delete#${TOKEN}`);
    mockFetch([
      {
        method: 'POST',
        path: '/careers/applications/delete',
        status: 400,
        body: { error: 'validation_failed' },
      },
    ]);
    renderWithIntl(<ApplicationLinkAction action="delete" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete my data' }));
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy();
  });

  it('never calls the API without a token', async () => {
    window.history.replaceState(null, '', '/careers/confirm');
    const fetch = mockFetch([]);
    renderWithIntl(<ApplicationLinkAction action="confirm" />);
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

const session: SessionResponse = {
  user: { id: UUID(9), email: 'r@acme.test', name: 'Rita', locale: 'en' },
  organization: { id: ORG, name: 'Acme', slug: 'acme' },
  role: 'RECRUITER',
};

const application = (overrides: Partial<Application> = {}): Application => ({
  id: UUID(20),
  jobId: JOB,
  jobTitle: 'Backend engineer',
  candidateId: UUID(30),
  candidateArchived: false,
  interviewId: null,
  status: 'NEW',
  name: 'Ana Pérez',
  email: 'ana@example.com',
  links: ['https://github.com/ana', 'javascript:alert(1)'],
  motivation: 'I like APIs.',
  locale: 'en',
  submittedAt: '2026-12-01T10:00:00.000Z',
  confirmedAt: '2026-12-01T10:05:00.000Z',
  reviewedAt: null,
  decidedAt: null,
  hasCv: true,
  profileStatus: 'READY',
  profile: {
    headline: 'Backend developer',
    yearsOfExperience: 4,
    seniority: 'MID',
    skills: ['NestJS', 'Go'],
    languages: ['es'],
    experience: [],
    summary: 'Builds APIs.',
  },
  profileQueued: false,
  fit: { matchedSkills: ['NestJS'], stackSize: 2, seniority: 'match' },
  ...overrides,
});

describe('ApplicationsInbox', () => {
  function routes(items: Application[]) {
    return [
      {
        method: 'GET',
        path: `/orgs/${ORG}/careers`,
        status: 200,
        body: { slug: 'acme', publishedJobs: 1, available: true },
      },
      { method: 'GET', path: `/orgs/${ORG}/jobs`, status: 200, body: { items: [] } },
      { method: 'GET', path: `/orgs/${ORG}/applications`, status: 200, body: { items } },
    ];
  }

  it('shows the profile, the fit signal and only safe links', async () => {
    mockFetch(routes([application()]));
    renderWithIntl(
      <SessionProvider value={session}>
        <ApplicationsInbox />
      </SessionProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Ana Pérez' })).toBeTruthy();
    expect(
      screen.getAllByRole('meter', { name: '1 of 2 stack technologies in the profile' }).length,
    ).toBeGreaterThan(0);
    const github = screen.getByRole('link', { name: 'https://github.com/ana' });
    expect(github.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(screen.queryByRole('link', { name: 'javascript:alert(1)' })).toBeNull();
    expect(screen.getByText('javascript:alert(1)')).toBeTruthy();
    // El RECRUITER no edita el slug (solo el OWNER).
    expect(screen.queryByRole('button', { name: 'Change address' })).toBeNull();
  });

  it('rejects after confirming in a dialog and updates the status', async () => {
    const fetch = mockFetch([
      ...routes([application()]),
      {
        method: 'POST',
        path: `/orgs/${ORG}/applications/${UUID(20)}/reject`,
        status: 200,
        body: application({ status: 'REJECTED', decidedAt: '2026-12-02T10:00:00.000Z' }),
      },
      {
        method: 'GET',
        path: `/orgs/${ORG}/applications/summary`,
        status: 200,
        body: { newCount: 0 },
      },
    ]);
    renderWithIntl(
      <SessionProvider value={session}>
        <ApplicationsInbox />
      </SessionProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => {
      expect(callsTo(fetch, 'POST', `/orgs/${ORG}/applications/${UUID(20)}/reject`)).toBe(1);
    });
    expect((await screen.findAllByText('Rejected')).length).toBeGreaterThan(0);
  });

  it('offers "Restore and invite" for an archived candidate, confirmed in a dialog', async () => {
    const fetch = mockFetch([
      ...routes([application({ candidateArchived: true })]),
      {
        method: 'POST',
        path: `/orgs/${ORG}/candidates/${UUID(30)}/restore`,
        status: 200,
        body: {
          id: UUID(30),
          name: 'Ana Pérez',
          email: 'ana@example.com',
          hasCv: true,
          profileStatus: 'READY',
          profile: null,
          archivedAt: null,
          createdAt: '2026-11-01T10:00:00.000Z',
        },
      },
      {
        method: 'POST',
        path: `/orgs/${ORG}/applications/${UUID(20)}/invite`,
        status: 201,
        body: {
          application: application({ status: 'INVITED', interviewId: UUID(40) }),
          interview: {
            id: UUID(40),
            jobId: JOB,
            candidateId: UUID(30),
            jobTitle: 'Backend engineer',
            candidateName: 'Ana Pérez',
            status: 'INVITED',
            linkExpiresAt: '2026-12-09T10:00:00.000Z',
            consentedAt: null,
            decision: 'PENDING',
            decisionReason: null,
            decidedAt: null,
            createdAt: '2026-12-02T10:00:00.000Z',
          },
        },
      },
      {
        method: 'GET',
        path: `/orgs/${ORG}/applications/summary`,
        status: 200,
        body: { newCount: 0 },
      },
    ]);
    renderWithIntl(
      <SessionProvider value={session}>
        <ApplicationsInbox />
      </SessionProvider>,
    );
    await screen.findByRole('heading', { name: 'Ana Pérez' });
    expect(screen.getAllByText('Archived').length).toBeGreaterThan(0);
    // No hay invitación directa que termine en 409: la acción explícita es restaurar e invitar.
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Restore and invite' }));
    const dialog = await screen.findByRole('dialog');
    expect(callsTo(fetch, 'POST', `/orgs/${ORG}/candidates/${UUID(30)}/restore`)).toBe(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore and invite' }));
    await waitFor(() => {
      expect(callsTo(fetch, 'POST', `/orgs/${ORG}/applications/${UUID(20)}/invite`)).toBe(1);
    });
    expect(callsTo(fetch, 'POST', `/orgs/${ORG}/candidates/${UUID(30)}/restore`)).toBe(1);
    expect(await screen.findByText('Interview created. We emailed them the link.')).toBeTruthy();
    expect(screen.queryAllByText('Archived')).toHaveLength(0);
  });

  it('syncs the status filter with the URL', async () => {
    mockFetch(routes([application()]));
    renderWithIntl(
      <SessionProvider value={session}>
        <ApplicationsInbox />
      </SessionProvider>,
    );
    await screen.findByRole('heading', { name: 'Ana Pérez' });
    fireEvent.click(screen.getByRole('button', { name: 'Invited' }));
    expect(router.replace).toHaveBeenCalledWith('/app/applications?status=INVITED', {
      scroll: false,
    });
  });
});
