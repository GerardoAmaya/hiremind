// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ChallengeTemplateKey } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { challengeDetail, JOB, ORG } from '@/test/challenge-fixtures';
import { connectionResponse, SHA, validationFail } from '@/test/github-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { JobChallengePanel } from './job-challenge-panel';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const PATH = `/orgs/${ORG}/jobs/${JOB}/challenge`;
const CONN = '/github/connection';
const NOT_FOUND = { error: 'not_found', message: 'x' };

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
    const fetch = mockFetch([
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

    fireEvent.click(within(group).getByRole('radio', { name: /Our repo/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate challenge' }));
    expect(await screen.findByText('Generating the challenge')).toBeTruthy();
    expect(generateBody(fetch)).toEqual({ source: { kind: 'org_repo' } });
  });

  it('sends builtin explicitly when the choice is shown but left on the template', async () => {
    const fetch = mockFetch([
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
    const fetch = mockFetch([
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
    const fetch = mockFetch([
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
    const own = within(group).getByRole<HTMLInputElement>('radio', { name: /Our repo/ });
    expect(own.disabled).toBe(true);
    expect(within(group).getByText('API only')).toBeTruthy();
    expect(screen.getByText(/Fullstack roles use the HireMind template for now/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Generate challenge' }));
    await screen.findByText('Generating the challenge');
    expect(generateBody(fetch)).toEqual({ source: { kind: 'builtin' } });
  });

  it('does not look up GitHub for non-code roles', async () => {
    const fetch = mockFetch([{ method: 'GET', path: PATH, status: 404, body: NOT_FOUND }]);
    renderPanel('QA');
    await screen.findByText('This job has no challenge yet.');
    expect(callsTo(fetch, 'GET', CONN)).toBe(0);
    expect(screen.queryByRole('group', { name: 'Challenge base' })).toBeNull();
  });

  it('shows the pinned commit on the review and explains a 409 on the own repo', async () => {
    const fetch = mockFetch([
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
    const own = await within(dialog).findByRole<HTMLInputElement>('radio', { name: /Our repo/ });
    expect(own.checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regenerate' }));
    expect(await screen.findByText(/Your repository is no longer ready/)).toBeTruthy();
    expect(generateBody(fetch)).toEqual({ source: { kind: 'org_repo' } });
    await waitFor(() => {
      expect(callsTo(fetch, 'GET', CONN)).toBe(2);
    });
  });

  it('labels builtin challenges on the review', async () => {
    mockFetch([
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
