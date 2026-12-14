// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ChallengeTemplateKey } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { challengeDetail, JOB, ORG, UUID } from '@/test/challenge-fixtures';
import {
  connectionResponse,
  SHA,
  templateList,
  validationFail,
  validationOk,
} from '@/test/github-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { JobChallengePanel } from './job-challenge-panel';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const PATH = `/orgs/${ORG}/jobs/${JOB}/challenge`;
const CONN = '/github/connection';
const NOT_FOUND = { error: 'not_found', message: 'x' };

type Routes = Parameters<typeof mockFetch>[0];

/** mockFetch + biblioteca de plantillas espejo de la validación de la conexión (ver fixtures). */
function mockPanel(routes: Routes) {
  const conn = routes.find((r) => r.path === CONN && r.method === 'GET');
  const body = conn?.body as
    { connection: { lastValidation: never; repo: unknown } | null } | undefined;
  const has = body?.connection?.repo != null;
  return mockFetch([
    ...routes,
    {
      method: 'GET',
      path: '/github/templates',
      status: 200,
      body: has ? templateList(body?.connection?.lastValidation ?? null) : { items: [], max: 10 },
    },
  ]);
}

function renderPanel(template: ChallengeTemplateKey = 'API') {
  return renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template={template} />);
}

function generateBody(fetch: ReturnType<typeof mockFetch>): unknown {
  const call = fetch.mock.calls.find(
    ([input, init]) => input === `/api/v1${PATH}/generate` && init?.method === 'POST',
  );
  const body = call?.[1]?.body;
  return body === undefined ? undefined : JSON.parse(String(body));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('challenge source choice', () => {
  it('offers “Our repo” for API roles with a validated repo and sends org_repo', async () => {
    const fetch = mockPanel([
      { method: 'GET', path: PATH, status: 404, body: NOT_FOUND },
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'POST',
        path: `${PATH}/generate`,
        status: 202,
        body: challengeDetail({ status: 'GENERATING', validation: [] }),
      },
    ]);
    renderPanel();
    const group = await screen.findByRole('group', { name: 'Challenge base' });
    expect(within(group).getByText('acme/orders-api @ a1b2c3d · node22')).toBeTruthy();
    expect(
      screen.getByText('Own-repository challenges are HTTP API only in this phase.'),
    ).toBeTruthy();
    const builtin = within(group).getByRole<HTMLInputElement>('radio', {
      name: /HireMind template/,
    });
    expect(builtin.checked).toBe(true);

    fireEvent.click(within(group).getByRole('radio', { name: /Your organization’s template/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate challenge' }));
    expect(await screen.findByText('Generating the challenge')).toBeTruthy();
    expect(generateBody(fetch)).toEqual({ source: { kind: 'org_repo', templateId: UUID(901) } });
  });

  it('sends builtin explicitly when the choice is shown but left on the template', async () => {
    const fetch = mockPanel([
      { method: 'GET', path: PATH, status: 404, body: NOT_FOUND },
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'POST',
        path: `${PATH}/generate`,
        status: 202,
        body: challengeDetail({ status: 'GENERATING', validation: [] }),
      },
    ]);
    renderPanel();
    await screen.findByRole('group', { name: 'Challenge base' });
    fireEvent.click(screen.getByRole('button', { name: 'Generate challenge' }));
    await screen.findByText('Generating the challenge');
    expect(generateBody(fetch)).toEqual({ source: { kind: 'builtin' } });
  });

  it('hides the choice without a validated, active repo and sends no body', async () => {
    const fetch = mockPanel([
      { method: 'GET', path: PATH, status: 404, body: NOT_FOUND },
      {
        method: 'GET',
        path: CONN,
        status: 200,
        body: connectionResponse({ lastValidation: validationFail() }),
      },
      {
        method: 'POST',
        path: `${PATH}/generate`,
        status: 202,
        body: challengeDetail({ status: 'GENERATING', validation: [] }),
      },
    ]);
    renderPanel();
    await screen.findByText('This job has no challenge yet.');
    await waitFor(() => {
      expect(callsTo(fetch, 'GET', CONN)).toBe(1);
    });
    expect(screen.queryByRole('group', { name: 'Challenge base' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Generate challenge' }));
    await screen.findByText('Generating the challenge');
    expect(generateBody(fetch)).toBeUndefined();
  });

  it('shows the own repo as API-only for fullstack roles', async () => {
    const fetch = mockPanel([
      { method: 'GET', path: PATH, status: 404, body: NOT_FOUND },
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'POST',
        path: `${PATH}/generate`,
        status: 202,
        body: challengeDetail({ template: 'FULLSTACK', status: 'GENERATING', validation: [] }),
      },
    ]);
    renderPanel('FULLSTACK');
    const group = await screen.findByRole('group', { name: 'Challenge base' });
    const own = within(group).getByRole<HTMLInputElement>('radio', {
      name: /Your organization’s template/,
    });
    expect(own.disabled).toBe(true);
    expect(within(group).getByText('API only')).toBeTruthy();
    expect(screen.getByText(/Fullstack roles use the HireMind template for now/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Generate challenge' }));
    await screen.findByText('Generating the challenge');
    expect(generateBody(fetch)).toEqual({ source: { kind: 'builtin' } });
  });

  it('does not look up GitHub for non-code roles', async () => {
    const fetch = mockPanel([{ method: 'GET', path: PATH, status: 404, body: NOT_FOUND }]);
    renderPanel('QA');
    await screen.findByText('This job has no challenge yet.');
    expect(callsTo(fetch, 'GET', CONN)).toBe(0);
    expect(screen.queryByRole('group', { name: 'Challenge base' })).toBeNull();
  });

  it('shows the pinned commit on the review and explains a 409 on the own repo', async () => {
    const fetch = mockPanel([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          source: {
            kind: 'org_repo',
            repoFullName: 'acme/orders-api',
            commitSha: SHA,
            runtime: 'node22',
          },
        }),
      },
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'POST',
        path: `${PATH}/generate`,
        status: 409,
        body: { error: 'conflict', message: 'x' },
      },
    ]);
    renderPanel();
    expect(await screen.findByText('acme/orders-api @ a1b2c3d · node22')).toBeTruthy();
    expect(screen.getByText(`Pinned commit ${SHA}`)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    const dialog = screen.getByRole('dialog', { name: 'Regenerate the challenge?' });
    // Regenerar repite el origen del reto actual por defecto.
    const own = await within(dialog).findByRole<HTMLInputElement>('radio', {
      name: /Your organization’s template/,
    });
    expect(own.checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regenerate' }));
    expect(await screen.findByText(/Your repository is no longer ready/)).toBeTruthy();
    expect(generateBody(fetch)).toEqual({ source: { kind: 'org_repo', templateId: UUID(901) } });
    await waitFor(() => {
      expect(callsTo(fetch, 'GET', CONN)).toBe(2);
    });
  });

  it('explains what happens with the own repo level (AI vs own stories)', async () => {
    const own = validationOk();
    if (!own.ok) throw new Error('fixture');
    mockPanel([
      { method: 'GET', path: PATH, status: 404, body: NOT_FOUND },
      {
        method: 'GET',
        path: CONN,
        status: 200,
        body: connectionResponse({
          lastValidation: {
            ...own,
            config: { ...own.config, stories: 'docs/historias.md' },
            storyCount: 2,
          },
        }),
      },
    ]);
    renderPanel();
    const group = await screen.findByRole('group', { name: 'Challenge base' });
    expect(screen.queryByTestId('org-repo-level')).toBeNull();
    fireEvent.click(within(group).getByRole('radio', { name: /Your organization’s template/ }));
    const note = screen.getByTestId('org-repo-level');
    expect(note.textContent).toContain('L1');
    expect(note.textContent).toContain('your 2 stories are used verbatim');
    expect(note.getAttribute('aria-live')).toBe('polite');
  });

  it('lists what to fix when the own stories cannot be tested', async () => {
    mockPanel([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          status: 'FAILED',
          failureReason: 'stories_untestable',
          failureDetail: [
            { storyKey: 'HU-2', message: 'It does not say what the API answers <b>on error</b>.' },
          ],
          source: {
            kind: 'org_repo',
            repoFullName: 'acme/orders-api',
            commitSha: SHA,
            runtime: 'node22',
            level: 'own_stories',
          },
        }),
      },
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
    ]);
    renderPanel();
    expect(await screen.findByText('What to fix in your stories')).toBeTruthy();
    expect(screen.getByText(/could not write objective tests/)).toBeTruthy();
    // Texto plano: el HTML del motivo nunca se interpreta.
    const message = screen.getByText('It does not say what the API answers <b>on error</b>.');
    expect(message.querySelector('b')).toBeNull();
    expect(message.closest('li')?.textContent).toContain('HU-2');
    expect(screen.getByText("Your team's stories · AI tests")).toBeTruthy();
  });

  it('explains level 2 (own tests) and lists what to fix in the company tests', async () => {
    const own = validationOk();
    if (!own.ok) throw new Error('fixture');
    mockPanel([
      { method: 'GET', path: PATH, status: 404, body: NOT_FOUND },
      {
        method: 'GET',
        path: CONN,
        status: 200,
        body: connectionResponse({
          lastValidation: {
            ...own,
            config: {
              ...own.config,
              stories: 'docs/historias.md',
              hidden_tests: 'hiremind-tests',
              test: 'npm test',
            },
            storyCount: 3,
            hiddenTestFiles: 2,
          },
        }),
      },
    ]);
    renderPanel();
    const group = await screen.findByRole('group', { name: 'Challenge base' });
    fireEvent.click(within(group).getByRole('radio', { name: /Your organization’s template/ }));
    const note = screen.getByTestId('org-repo-level');
    expect(note.textContent).toContain('L2');
    expect(note.textContent).toContain('your 3 stories and your hidden tests, no AI');
    cleanup();

    mockPanel([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          status: 'FAILED',
          failureReason: 'own_tests_invalid',
          failureDetail: [{ storyKey: 'HU-1', message: 'No test is tagged "HU-1 AC-2".' }],
          source: {
            kind: 'org_repo',
            repoFullName: 'acme/orders-api',
            commitSha: SHA,
            runtime: 'node22',
            level: 'own_tests',
          },
        }),
      },
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
    ]);
    renderPanel();
    expect(await screen.findByText('What to fix in your tests')).toBeTruthy();
    expect(screen.getByText(/did not pass the sandbox check/)).toBeTruthy();
    expect(screen.getByText('No test is tagged "HU-1 AC-2".').closest('li')?.textContent).toContain(
      'HU-1',
    );
    expect(screen.getByText("Your team's stories and tests")).toBeTruthy();
  });

  it('labels builtin challenges on the review', async () => {
    mockPanel([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({ source: { kind: 'builtin' } }),
      },
      { method: 'GET', path: CONN, status: 200, body: { enabled: true, connection: null } },
    ]);
    renderPanel();
    expect(await screen.findByText('HireMind template')).toBeTruthy();
  });
});
