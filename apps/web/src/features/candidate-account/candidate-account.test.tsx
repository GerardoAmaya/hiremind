// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  type CandidateApplication,
  type CandidateProfileProposal,
} from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplyPanel } from '@/features/careers/apply-panel';
import { resetCandidateSession } from '@/lib/candidate/session';
import type { ProfileFormState } from '@/lib/candidate/profile-form';
import { UUID } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { CandidateAccountShell } from './account-shell';
import { ApplicationsList } from './applications-list';
import { CandidateMenu } from './candidate-menu';
import { CvCard } from './cv-card';
import { CvImport } from './cv-import';
import { CandidateSignIn } from './candidate-sign-in';
import { CandidateVerify } from './candidate-verify';
import { ImportReview } from './import-review';
import { LanguageList } from './language-list';
import { PrivacyPanel } from './privacy-panel';
import { interceptedHref, requestCandidateLeave, useUnsavedGuard } from './use-unsaved-guard';

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn() };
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
  router.push.mockReset();
  router.back.mockReset();
  pathname = '/careers/acme-1a2b3c/job';
});

function renderPanel(accountHint: boolean, jobLanguage?: 'es' | 'en') {
  return renderWithIntl(
    <ApplyPanel
      slug="acme-1a2b3c"
      jobId={JOB}
      jobTitle="Backend engineer"
      jobLanguage={jobLanguage}
      orgName="Acme"
      consentVersion="careers-2026-12"
      accountHint={accountHint}
    />,
  );
}

const application = (
  status: CandidateApplication['status'],
  interview: CandidateApplication['interview'] = null,
): CandidateApplication => ({
  id: UUID(20),
  status,
  interview,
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

  it('sends the CV of the job language and lets the person pick the other one', async () => {
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/candidate-auth/me',
        status: 200,
        body: { account: { ...SESSION.account, cvLanguages: ['es', 'en'] } },
      },
      {
        method: 'POST',
        path: `/careers/acme-1a2b3c/jobs/${JOB}/applications/account`,
        status: 201,
        body: { status: 'submitted', application: application('SUBMITTED'), cvLanguage: 'es' },
      },
    ]);
    renderPanel(true, 'en');
    const form = await screen.findByTestId('account-apply');
    const english = within(form).getByRole('radio', { name: 'English' }) as HTMLInputElement;
    const spanish = within(form).getByRole('radio', { name: 'Spanish' }) as HTMLInputElement;
    expect(english.checked).toBe(true);
    expect(within(form).getByText(/The opening is in English/)).toBeTruthy();
    fireEvent.click(spanish);
    expect(spanish.checked).toBe(true);
    fireEvent.click(screen.getByLabelText(/I agree that Acme and HireMind/));
    fireEvent.click(within(form).getByRole('button', { name: /apply with my profile/i }));
    expect(await screen.findByText('We sent your CV in Spanish.')).toBeTruthy();
    const call = fetchMock.mock.calls.find(([input]) => input.includes('/applications/account'));
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ cvLanguage: 'es' });
  });

  it('says clearly when only the CV in the other language exists', async () => {
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/candidate-auth/me',
        status: 200,
        body: { account: { ...SESSION.account, cvLanguages: ['es'] } },
      },
      {
        method: 'POST',
        path: `/careers/acme-1a2b3c/jobs/${JOB}/applications/account`,
        status: 201,
        body: { status: 'submitted', application: application('SUBMITTED'), cvLanguage: 'es' },
      },
    ]);
    renderPanel(true, 'en');
    const form = await screen.findByTestId('account-apply');
    expect(within(form).queryByRole('radio')).toBeNull();
    expect(within(form).getByTestId('account-apply-cv').textContent).toBe(
      'This opening is in English and you only have a CV in Spanish: we will send that one.',
    );
    expect(within(form).getByRole('link', { name: 'Add a CV in English' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/I agree that Acme and HireMind/));
    fireEvent.click(within(form).getByRole('button', { name: /apply with my profile/i }));
    expect(await screen.findByText('Application sent')).toBeTruthy();
    const call = fetchMock.mock.calls.find(([input]) => input.includes('/applications/account'));
    // Sin elección a mano no se manda cvLanguage: la API aplica la regla con los CV al día.
    expect(JSON.parse(String(call?.[1]?.body))).not.toHaveProperty('cvLanguage');
  });

  it('shows the matching CV without a selector when only that one exists', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate-auth/me',
        status: 200,
        body: { account: { ...SESSION.account, cvLanguages: ['en'] } },
      },
    ]);
    renderPanel(true, 'en');
    const form = await screen.findByTestId('account-apply');
    expect(within(form).getByTestId('account-apply-cv').textContent).toBe(
      'We will send your CV in English (the language of the opening).',
    );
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

  it('links "Upload CV" back to this job', async () => {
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
    const link = within(form).getByRole('link', { name: 'Upload CV' });
    expect(link.getAttribute('href')).toBe(
      `/candidate/profile?returnTo=${encodeURIComponent(`/careers/acme-1a2b3c/${JOB}`)}`,
    );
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

describe('CandidateAccountShell', () => {
  const renderShell = (locale: 'en' | 'es' = 'en') =>
    renderWithIntl(
      <CandidateAccountShell>
        <p>content</p>
      </CandidateAccountShell>,
      locale,
    );

  afterEach(() => {
    delete (window as { navigation?: unknown }).navigation;
    window.sessionStorage.clear();
  });

  it('"Go back" only navigates back; signing out is a separate, labelled action', async () => {
    pathname = '/candidate/profile';
    const fetchMock = mockFetch([
      { method: 'GET', path: '/candidate-auth/me', status: 200, body: SESSION },
      { method: 'POST', path: '/candidate-auth/logout', status: 204 },
    ]);
    (window as { navigation?: unknown }).navigation = { canGoBack: true };
    renderShell();
    await screen.findByText('ana@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(callsTo(fetchMock, 'POST', '/candidate-auth/logout')).toBe(0);

    const signOut = screen.getByRole('button', { name: 'Sign out' });
    expect(signOut).not.toBe(screen.getByRole('button', { name: 'Go back' }));
    fireEvent.click(signOut);
    await waitFor(() => {
      expect(callsTo(fetchMock, 'POST', '/candidate-auth/logout')).toBe(1);
    });
  });

  it('without history of this site, goes to the last careers page or the home page', async () => {
    pathname = '/candidate/profile';
    mockFetch([{ method: 'GET', path: '/candidate-auth/me', status: 200, body: SESSION }]);
    (window as { navigation?: unknown }).navigation = { canGoBack: false };
    renderShell('es');
    await screen.findByText('ana@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Volver atrás' }));
    expect(router.back).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenLastCalledWith('/');
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeTruthy();

    window.sessionStorage.setItem('hm:last-careers-path', `/careers/acme-1a2b3c/${JOB}`);
    fireEvent.click(screen.getByRole('button', { name: 'Volver atrás' }));
    expect(router.push).toHaveBeenLastCalledWith(`/careers/acme-1a2b3c/${JOB}`);
  });

  it('the careers header remembers the careers page for "Go back"', () => {
    pathname = `/careers/acme-1a2b3c/${JOB}`;
    renderWithIntl(<CandidateMenu hint={false} />);
    expect(window.sessionStorage.getItem('hm:last-careers-path')).toBe(
      `/careers/acme-1a2b3c/${JOB}`,
    );
  });
});

describe('CvCard', () => {
  const profile = {
    id: UUID(9),
    email: 'ana@example.test',
    name: 'Ana Pérez',
    phone: null,
    location: null,
    headline: null,
    summary: null,
    links: [],
    languages: [],
    locale: 'en' as const,
    cvs: { es: { sizeBytes: 2048, uploadedAt: '2026-12-01T10:00:00.000Z' } },
    photo: null,
    googlePhotoAvailable: false,
    signInMethods: ['email' as const],
    consentVersion: 'v',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };

  it('shows one slot per language with its own actions and removes after confirming', async () => {
    const fetchMock = mockFetch([
      {
        method: 'DELETE',
        path: '/candidate-account/cv/es',
        status: 200,
        body: { ...profile, cvs: {} },
      },
    ]);
    const onChange = vi.fn();
    renderWithIntl(<CvCard profile={profile} onChange={onChange} />);
    const es = screen.getByTestId('cv-slot-es');
    const en = screen.getByTestId('cv-slot-en');
    expect(within(es).getByRole('heading', { name: 'CV in Spanish' })).toBeTruthy();
    expect(within(es).getByText(/PDF, uploaded/)).toBeTruthy();
    expect(within(en).getByText('No CV in English yet.')).toBeTruthy();
    expect(within(en).getByRole('button', { name: 'Upload CV in English' })).toBeTruthy();
    expect(within(en).queryByRole('button', { name: /Remove/ })).toBeNull();

    fireEvent.click(within(es).getByRole('button', { name: 'Remove CV in Spanish' }));
    expect(callsTo(fetchMock, 'DELETE', '/candidate-account/cv/es')).toBe(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove CV' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ cvs: {} }));
    });
    expect(callsTo(fetchMock, 'DELETE', '/candidate-account/cv/es')).toBe(1);
    // El foco no cae en <body>: va al aviso del resultado.
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('role')).toBe('status');
    });
    expect(document.activeElement?.textContent).toContain('CV in Spanish');
  });

  it('announces a failed removal as an alert', async () => {
    mockFetch([{ method: 'DELETE', path: '/candidate-account/cv/es', status: 500, body: {} }]);
    renderWithIntl(<CvCard profile={profile} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove CV in Spanish' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove CV' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

describe('PrivacyPanel notice version', () => {
  const profile = {
    id: UUID(9),
    email: 'ana@example.test',
    name: 'Ana Pérez',
    phone: null,
    location: null,
    headline: null,
    summary: null,
    links: [],
    languages: [],
    locale: 'en' as const,
    cvs: {},
    photo: null,
    googlePhotoAvailable: false,
    signInMethods: ['email' as const],
    consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION as string,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };

  it('shows the accepted version without any notice when it is the current one', () => {
    renderWithIntl(<PrivacyPanel profile={profile} />);
    expect(
      screen.getByText(`You accepted the data policy (${CANDIDATE_ACCOUNT_CONSENT_VERSION}).`, {
        exact: false,
      }),
    ).toBeTruthy();
    expect(screen.queryByText(/newer version of the policy/)).toBeNull();
  });

  it('only informs about a newer version: no re-consent, nothing blocked', () => {
    renderWithIntl(
      <PrivacyPanel profile={{ ...profile, consentVersion: 'candidate-account-2026-12' }} />,
    );
    expect(
      screen.getByText(/You accepted the data policy \(candidate-account-2026-12\)\./),
    ).toBeTruthy();
    expect(
      screen.getByText(
        new RegExp(`newer version of the policy \\(${CANDIDATE_ACCOUNT_CONSENT_VERSION}\\)`),
      ),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Read the policy' }).getAttribute('href')).toBe(
      '/privacy#candidate-account',
    );
    // Sin casilla ni botón para volver a aceptar: exportar y borrar siguen disponibles.
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Download my data (JSON)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeTruthy();
  });
});

describe('CvImport', () => {
  it('invites to import when there is no CV yet', () => {
    renderWithIntl(<CvImport onProposal={vi.fn()} />, 'es');
    expect(screen.getByRole('heading', { name: 'Importar desde CV (PDF)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Importar desde CV \(PDF\)/ })).toBeTruthy();
  });

  it('confirms a fresh import and still offers to import again', () => {
    renderWithIntl(<CvImport onProposal={vi.fn()} status="imported" />, 'es');
    expect(screen.getByRole('heading', { name: 'Importado con éxito' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Importar de nuevo/ }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('says the CV is already on the profile when one is saved', () => {
    renderWithIntl(<CvImport onProposal={vi.fn()} status="ready" />, 'es');
    expect(screen.getByRole('heading', { name: 'Tu CV ya está en tu perfil' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Importar de nuevo/ })).toBeTruthy();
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
    documentLanguage: 'other',
    promptRef: 'candidate-account-profile@2',
  };
  const savedEs = { es: { sizeBytes: 10, uploadedAt: '2026-12-01T10:00:00.000Z' } };

  it('moves focus to the review heading when it opens', () => {
    renderWithIntl(
      <ImportReview
        fileName="cv.pdf"
        form={form}
        proposal={proposal}
        cvs={savedEs}
        accountLocale="en"
        onApply={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toContain('Review the proposal');
  });

  it('preselects only changed fields and hands back the edited values', () => {
    const onApply = vi.fn();
    renderWithIntl(
      <ImportReview
        fileName="linkedin.pdf"
        form={form}
        proposal={proposal}
        cvs={{}}
        accountLocale="en"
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
    const [drafts, selected, cvLanguage] = onApply.mock.calls[0] as [
      Record<string, unknown>,
      Set<string>,
      string | null,
    ];
    expect(drafts.headline).toBe('Backend developer (Node)');
    expect(drafts.links).toEqual(['https://github.com/ana']);
    expect([...selected].sort()).toEqual(['headline', 'links']);
    // Idioma no reconocido: la casilla del idioma de la cuenta.
    expect(cvLanguage).toBe('en');
  });

  it('defaults the CV slot to the detected language and lets the person change it', () => {
    const onApply = vi.fn();
    renderWithIntl(
      <ImportReview
        fileName="cv.pdf"
        form={form}
        proposal={{ ...proposal, documentLanguage: 'es' }}
        cvs={savedEs}
        accountLocale="en"
        onApply={onApply}
        onDiscard={vi.fn()}
      />,
    );
    const useAsCv = screen.getByRole('checkbox', {
      name: /Also use this PDF as my CV/,
    }) as HTMLInputElement;
    // Ya hay CV en español: no se reemplaza solo y el idioma no se elige hasta marcar la casilla.
    expect(useAsCv.checked).toBe(false);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText('Replaces your saved CV in Spanish.')).toBeTruthy();
    fireEvent.click(useAsCv);
    const spanish = screen.getByRole('radio', { name: 'Spanish' }) as HTMLInputElement;
    expect(spanish.checked).toBe(true);
    expect(screen.getByRole('group', { name: 'Save as' }).getAttribute('aria-describedby')).toBe(
      screen.getByText('The PDF looks like it is in Spanish.').id,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'English' }));
    expect(screen.getByText('It is saved as your CV in English.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /move to the form/i }));
    expect(onApply.mock.calls[0]?.[2]).toBe('en');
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

describe('ApplicationsList invitation resend', () => {
  it('resends the interview link from an invited row', async () => {
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED')] },
      },
      {
        method: 'POST',
        path: `/candidate-account/applications/${UUID(20)}/resend-invitation`,
        status: 202,
        body: { status: 'sent' },
      },
    ]);
    renderWithIntl(<ApplicationsList />);
    fireEvent.click(await screen.findByRole('button', { name: /Resend invitation/ }));
    expect(await screen.findByText(/We sent a new link to your email/)).toBeTruthy();
    expect(
      callsTo(fetchMock, 'POST', `/candidate-account/applications/${UUID(20)}/resend-invitation`),
    ).toBe(1);
  });

  it('explains the daily resend limit', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED')] },
      },
      {
        method: 'POST',
        path: `/candidate-account/applications/${UUID(20)}/resend-invitation`,
        status: 429,
        body: { error: 'rate_limited', message: 'x' },
      },
    ]);
    renderWithIntl(<ApplicationsList />);
    fireEvent.click(await screen.findByRole('button', { name: /Resend invitation/ }));
    expect(await screen.findByText(/You already asked for several links today/)).toBeTruthy();
  });

  it('focuses the result after deleting the data at a company', async () => {
    mockFetch([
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
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete data' }),
    );
    await waitFor(() => {
      expect(document.activeElement?.textContent).toMatch(/We requested the deletion/);
    });
  });
});

describe('ApplicationsList direct interview access', () => {
  const OPEN_PATH = `/candidate-account/applications/${UUID(20)}/interview-session`;

  beforeEach(() => {
    router.push.mockReset();
  });

  it('opens a ready interview from the account without the email link', async () => {
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED', 'available')] },
      },
      { method: 'POST', path: OPEN_PATH, status: 200, body: { status: 'ready', url: '/i' } },
    ]);
    renderWithIntl(<ApplicationsList />);
    expect(await screen.findByText(/Go straight in with your account/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Go to interview/ }));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith('/i');
    });
    expect(callsTo(fetchMock, 'POST', OPEN_PATH)).toBe(1);
    // Reenviar sigue disponible como acción secundaria.
    expect(screen.getByRole('button', { name: /Resend invitation/ })).toBeTruthy();
  });

  it('shows a clear status instead of the button when the interview is not usable', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: {
          items: [
            application('INVITED', 'completed'),
            { ...application('INVITED', 'expired'), id: UUID(21) },
            { ...application('INVITED', 'closed'), id: UUID(22) },
            { ...application('INVITED', 'ended'), id: UUID(23) },
            { ...application('INVITED', 'in_review'), id: UUID(24) },
          ],
        },
      },
    ]);
    renderWithIntl(<ApplicationsList />);
    expect(await screen.findByText(/You completed the interview/)).toBeTruthy();
    expect(screen.getByText(/Your interview link expired/)).toBeTruthy();
    expect(screen.getByText(/The company closed this process/)).toBeTruthy();
    expect(screen.getByText(/The interview expired before it was completed/)).toBeTruthy();
    expect(screen.getByText(/The company is evaluating your results/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Go to interview/ })).toBeNull();
    // Solo el link renovable ofrece pedir uno nuevo; una entrevista EXPIRED (ended) no.
    const resend = screen.getAllByRole('button', { name: /Resend invitation/ });
    expect(resend).toHaveLength(1);
    expect(resend[0]?.closest('li')?.textContent).toMatch(/Your interview link expired/);
    // Solo el link renovable lleva marco ámbar; las terminadas, neutro.
    const rows = screen.getAllByRole('listitem').filter((li) => li.hasAttribute('aria-labelledby'));
    expect(rows.map((li) => li.className.match(/border-(pass\/50|amber\/40|border)/)?.[1])).toEqual(
      ['border', 'amber/40', 'border', 'border', 'border'],
    );
  });

  it('after renewing an expired link, reloads the row so the interview can be opened', async () => {
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED', 'expired')] },
      },
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED', 'available')] },
      },
      {
        method: 'POST',
        path: `/candidate-account/applications/${UUID(20)}/resend-invitation`,
        status: 202,
        body: { status: 'sent' },
      },
    ]);
    renderWithIntl(<ApplicationsList />);
    fireEvent.click(await screen.findByRole('button', { name: /Resend invitation/ }));
    expect(await screen.findByRole('button', { name: /Go to interview/ })).toBeTruthy();
    expect(screen.getByText(/We sent a new link to your email/)).toBeTruthy();
    expect(callsTo(fetchMock, 'GET', '/candidate-account/applications')).toBe(2);
  });

  it('a later successful resend replaces an earlier open error', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED', 'available')] },
      },
      {
        method: 'POST',
        path: OPEN_PATH,
        status: 429,
        body: { error: 'rate_limited', message: 'x' },
      },
      {
        method: 'POST',
        path: `/candidate-account/applications/${UUID(20)}/resend-invitation`,
        status: 202,
        body: { status: 'sent' },
      },
    ]);
    renderWithIntl(<ApplicationsList />);
    fireEvent.click(await screen.findByRole('button', { name: /Go to interview/ }));
    expect(await screen.findByText(/You opened the interview many times/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Resend invitation/ }));
    expect(await screen.findByText(/We sent a new link to your email/)).toBeTruthy();
    expect(screen.queryByText(/You opened the interview many times/)).toBeNull();
  });

  it('refreshes the row when the interview stopped being usable', async () => {
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED', 'available')] },
      },
      {
        method: 'GET',
        path: '/candidate-account/applications',
        status: 200,
        body: { items: [application('INVITED', 'completed')] },
      },
      {
        method: 'POST',
        path: OPEN_PATH,
        status: 409,
        body: { error: 'conflict', message: 'The interview is completed' },
      },
    ]);
    renderWithIntl(<ApplicationsList />);
    fireEvent.click(await screen.findByRole('button', { name: /Go to interview/ }));
    expect(await screen.findByText(/The interview is no longer available/)).toBeTruthy();
    expect(await screen.findByText(/You completed the interview/)).toBeTruthy();
    // El botón desapareció: el foco queda en el mensaje de la fila, no en <body>.
    await waitFor(() => {
      expect(document.activeElement?.textContent).toMatch(/The interview is no longer available/);
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(callsTo(fetchMock, 'GET', '/candidate-account/applications')).toBe(2);
  });
});

describe('CandidateSignIn', () => {
  it('sends the magic link without the consent box (returning accounts)', async () => {
    const fetchMock = mockFetch([
      { method: 'GET', path: '/candidate-auth/providers', status: 200, body: { google: false } },
      { method: 'POST', path: '/candidate-auth/magic-link', status: 202, body: { status: 'sent' } },
    ]);
    renderWithIntl(<CandidateSignIn returnTo={null} error={null} deleted={false} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: /email me the link/i }));
    expect(await screen.findByText('Check your email')).toBeTruthy();
    const call = fetchMock.mock.calls.find(
      ([input]) => input === '/api/v1/candidate-auth/magic-link',
    );
    const body = JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
    expect(body).toEqual({ email: 'ana@example.test', locale: 'en' });
  });

  it('links the consent box to the candidate account section of the policy', () => {
    mockFetch([
      { method: 'GET', path: '/candidate-auth/providers', status: 200, body: { google: false } },
    ]);
    renderWithIntl(<CandidateSignIn returnTo={null} error={null} deleted={false} />);
    expect(screen.getByRole('link', { name: 'Read the data policy' }).getAttribute('href')).toBe(
      '/privacy#candidate-account',
    );
  });
});

describe('CandidateVerify', () => {
  const TOKEN = 'a'.repeat(43);

  beforeEach(() => {
    window.history.replaceState(null, '', `/candidate/verify#${TOKEN}`);
  });

  it('shows the masked email of the link before signing in', async () => {
    const fetchMock = mockFetch([
      {
        method: 'POST',
        path: '/candidate-auth/magic-link/preview',
        status: 200,
        body: { email: 'a***@e***.test', consentRequired: false },
      },
      {
        method: 'POST',
        path: '/candidate-auth/magic-link/verify',
        status: 200,
        body: { ...SESSION, returnTo: '/candidate/profile' },
      },
    ]);
    renderWithIntl(<CandidateVerify />);
    expect((await screen.findByTestId('verify-as')).textContent).toContain('a***@e***.test');
    expect(screen.getByRole('link', { name: 'This is not me' }).getAttribute('href')).toBe(
      '/candidate/sign-in',
    );
    expect(callsTo(fetchMock, 'POST', '/candidate-auth/magic-link/verify')).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: /sign in to my account/i }));
    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith('/candidate/profile');
    });
  });

  it('asks for the policy before creating a new account from a link without consent', async () => {
    const fetchMock = mockFetch([
      {
        method: 'POST',
        path: '/candidate-auth/magic-link/preview',
        status: 200,
        body: { email: 'n***@e***.test', consentRequired: true },
      },
      {
        method: 'POST',
        path: '/candidate-auth/magic-link/verify',
        status: 200,
        body: { ...SESSION, returnTo: '/candidate/profile' },
      },
    ]);
    renderWithIntl(<CandidateVerify />);
    await screen.findByTestId('verify-as');
    const action = screen.getByRole('button', { name: /sign in to my account/i });
    fireEvent.click(action);
    expect(await screen.findByText('Check the box to create your account.')).toBeTruthy();
    expect(callsTo(fetchMock, 'POST', '/candidate-auth/magic-link/verify')).toBe(0);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(action);
    await waitFor(() => {
      expect(callsTo(fetchMock, 'POST', '/candidate-auth/magic-link/verify')).toBe(1);
    });
    const call = fetchMock.mock.calls.find(
      ([input]) => input === '/api/v1/candidate-auth/magic-link/verify',
    );
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ token: TOKEN, consent: true });
  });
});

describe('LanguageList', () => {
  it('keeps a typed language when the field loses focus', () => {
    const onChange = vi.fn();
    renderWithIntl(<LanguageList id="langs" values={[]} onChange={onChange} />);
    const input = screen.getByLabelText('Languages');
    fireEvent.change(input, { target: { value: 'English (C1)' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith(['English (C1)']);
  });
});

describe('unsaved changes guard', () => {
  function clickOn(href: string, init: MouseEventInit = {}): MouseEvent {
    const anchor = document.createElement('a');
    anchor.href = href;
    document.body.append(anchor);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
    Object.defineProperty(event, 'target', { value: anchor });
    anchor.remove();
    return event;
  }

  it('"Go back" asks before leaving unsaved changes and goes on after confirming', () => {
    const go = vi.fn();
    // Sin cambios: navega directo.
    const clean = renderHook(() => useUnsavedGuard(false));
    requestCandidateLeave(go);
    expect(go).toHaveBeenCalledTimes(1);
    clean.unmount();

    const dirty = renderHook(() => useUnsavedGuard(true));
    act(() => {
      requestCandidateLeave(go);
    });
    expect(go).toHaveBeenCalledTimes(1);
    expect(dirty.result.current.pending).not.toBeNull();
    act(() => {
      dirty.result.current.stay();
    });
    expect(dirty.result.current.pending).toBeNull();
    act(() => {
      requestCandidateLeave(go);
    });
    act(() => {
      dirty.result.current.leave();
    });
    expect(go).toHaveBeenCalledTimes(2);
    expect(router.push).not.toHaveBeenCalled();
    dirty.unmount();
  });

  it('does not ask again with the native prompt once leaving was confirmed', () => {
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const dirty = renderHook(() => useUnsavedGuard(true));
    expect(unload()).toBe(true);
    act(() => {
      requestCandidateLeave(() => undefined);
    });
    act(() => {
      dirty.result.current.leave();
    });
    // history.back hacia otro documento: beforeunload ya no frena.
    expect(unload()).toBe(false);
    dirty.unmount();
  });

  it('intercepts only plain clicks on internal links to another page', () => {
    window.history.replaceState(null, '', '/candidate/profile');
    expect(interceptedHref(clickOn('/candidate/applications'), window.location)).toBe(
      '/candidate/applications',
    );
    expect(interceptedHref(clickOn('/candidate/profile#x'), window.location)).toBeNull();
    expect(interceptedHref(clickOn('https://evil.test/'), window.location)).toBeNull();
    expect(
      interceptedHref(clickOn('/candidate/applications', { metaKey: true }), window.location),
    ).toBeNull();
  });
});
