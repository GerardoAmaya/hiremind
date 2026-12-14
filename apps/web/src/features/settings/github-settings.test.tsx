// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { SessionResponse } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/features/shell/session-context';
import type { SetupNotice } from '@/lib/github/github';
import { ORG, UUID } from '@/test/challenge-fixtures';
import {
  connectionResponse,
  REPOS,
  template,
  templateList,
  validationFail,
} from '@/test/github-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { GithubSettings } from './github-settings';

const replace = vi.fn();
const router = { replace, push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const CONN = '/github/connection';
const REPOS_PAGE_1 = '/github/repos?page=1';
const TEMPLATES = '/github/templates';

type Routes = Parameters<typeof mockFetch>[0];

/**
 * Como mockFetch, pero añade la biblioteca de plantillas: una plantilla con la validación que
 * traiga la conexión (compatibilidad: el repo base viejo es la primera plantilla).
 */
function mockSettings(routes: Routes) {
  const conn = routes.find((r) => r.path === CONN && r.method === 'GET');
  const body = conn?.body as
    { connection: { lastValidation: never; repo: unknown } | null } | undefined;
  const has = body?.connection?.repo != null;
  const extra: Routes = routes.some((r) => r.path === TEMPLATES && r.method === 'GET')
    ? []
    : [
        {
          method: 'GET',
          path: TEMPLATES,
          status: 200,
          body: has
            ? templateList(body?.connection?.lastValidation ?? null)
            : { items: [], max: 10 },
        },
      ];
  return mockFetch([...routes, ...extra]);
}

function session(role: SessionResponse['role']): SessionResponse {
  return {
    user: { id: UUID(1), email: 'o@acme.test', name: 'Olga', locale: 'en' },
    organization: { id: ORG, name: 'Acme', slug: 'acme' },
    role,
  };
}

function renderSettings(
  role: SessionResponse['role'] = 'OWNER',
  setupNotice: SetupNotice | null = null,
) {
  return renderWithIntl(
    <SessionProvider value={session(role)}>
      <GithubSettings setupNotice={setupNotice} />
    </SessionProvider>,
  );
}

function bodyOf(fetch: ReturnType<typeof mockFetch>, method: string, path: string): unknown {
  const call = fetch.mock.calls.find(
    ([input, init]) => input === `/api/v1${path}` && init?.method === method,
  );
  return JSON.parse(String(call?.[1]?.body));
}

beforeEach(() => {
  replace.mockReset();
  window.history.replaceState(null, '', '/app/settings/github');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('GithubSettings · not connected', () => {
  it('explains the integration and links the OWNER to the install flow', async () => {
    mockFetch([
      { method: 'GET', path: CONN, status: 200, body: { enabled: true, connection: null } },
    ]);
    renderSettings();
    const link = await screen.findByRole('link', { name: /Connect GitHub/ });
    // Navegación completa a la API (no fetch): responde 302 hacia GitHub.
    expect(link.getAttribute('href')).toBe('/api/v1/github/install');
    expect(screen.getByText('Your code never leaves your GitHub.')).toBeTruthy();
    expect(screen.getByText(/read access to the repositories you select/)).toBeTruthy();
  });

  it('shows a disabled state when the server has no GitHub App configured', async () => {
    mockFetch([
      { method: 'GET', path: CONN, status: 200, body: { enabled: false, connection: null } },
    ]);
    renderSettings();
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Connect GitHub' });
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/isn’t configured on this server/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Connect GitHub/ })).toBeNull();
  });

  it('tells a RECRUITER that only the OWNER can connect', async () => {
    mockSettings([
      { method: 'GET', path: CONN, status: 200, body: { enabled: true, connection: null } },
    ]);
    renderSettings('RECRUITER');
    expect(await screen.findByText('Only the OWNER can connect GitHub.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Connect GitHub/ })).toBeNull();
  });
});

describe('GithubSettings · connected', () => {
  it('shows account, status and the validated repo as a terminal check list', async () => {
    mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
    ]);
    renderSettings();
    expect(await screen.findByText('acme')).toBeTruthy();
    expect(screen.getByText('Organization')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    const log = await screen.findByRole('log', { name: 'Repository validation result' });
    expect(within(log).getByText('hiremind repo check acme/orders-api@a1b2c3d')).toBeTruthy();
    expect(within(log).getByText('hiremind.yml found and valid')).toBeTruthy();
    expect(within(log).getByText('runtime node22 · port 3000 · health /health')).toBeTruthy();
    expect(within(log).getByText('ready for challenges')).toBeTruthy();
    expect(within(log).getByText('120 / 3000')).toBeTruthy();
    expect(await screen.findByRole('combobox', { name: 'Repository' })).toBeTruthy();
  });

  it('renders every typed issue in plain language with how to fix it', async () => {
    mockSettings([
      {
        method: 'GET',
        path: CONN,
        status: 200,
        body: connectionResponse({
          lastValidation: validationFail([
            { code: 'missing_config' },
            {
              code: 'invalid_config',
              issues: [
                { path: ['port'], message: 'Too small: expected number to be >=1024' },
                { path: [], message: 'Unrecognized key: "env"' },
              ],
            },
            { code: 'too_large', bytes: 30 * 1024 * 1024, maxBytes: 25 * 1024 * 1024 },
            { code: 'too_many_files', files: 4100, maxFiles: 3000 },
            { code: 'unsupported_runtime', runtime: 'ruby3' },
            { code: 'not_accessible' },
            { code: 'stories_missing', path: 'docs/historias.md' },
            {
              code: 'stories_invalid',
              path: 'docs/stories.md',
              issues: [
                { line: 7, story: 'HU-2', message: 'Expected "### AC-2" (criteria go in order)' },
                { line: null, story: null, message: 'At most 5 stories are allowed' },
              ],
            },
          ]),
        }),
      },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
    ]);
    renderSettings();
    const log = await screen.findByRole('log', { name: 'Repository validation result' });
    expect(within(log).getAllByText('[FAIL]')).toHaveLength(8);
    expect(within(log).getByText('8 problems to fix')).toBeTruthy();
    expect(within(log).getByText('docs/historias.md not found')).toBeTruthy();

    expect(screen.getByText('hiremind.yml is missing')).toBeTruthy();
    expect(screen.getByText(/root of the default branch \(main\)/)).toBeTruthy();
    // Ejemplo copiable para el runtime elegido (node22 por defecto, cambia a Python).
    const example = screen.getByLabelText('Example hiremind.yml for node22');
    expect(example.textContent).toContain('runtime: node22');
    fireEvent.click(screen.getByRole('radio', { name: 'python3.12' }));
    expect(screen.getByLabelText('Example hiremind.yml for python3.12').textContent).toContain(
      'pip install -r requirements.txt',
    );
    expect(screen.getAllByRole('button', { name: 'Copy' }).length).toBeGreaterThan(0);

    // invalid_config: rutas de campo, y el documento entero cuando la ruta está vacía.
    const fieldRow = screen.getByText('Too small: expected number to be >=1024').closest('div');
    expect(fieldRow?.querySelector('dt')?.textContent).toBe('port');
    expect(screen.getAllByText('(whole file)')).toHaveLength(2);

    expect(screen.getByText('It weighs 30 MB; the limit is 25 MB.')).toBeTruthy();
    expect(screen.getByText('It has 4100 files; the limit is 3000.')).toBeTruthy();
    expect(
      screen.getByText(/asks for “ruby3”. Supported runtimes: node22, python3.12, java21/),
    ).toBeTruthy();
    expect(screen.getByText(/open the HireMind app settings for acme/)).toBeTruthy();
    // Reto propio: archivo de historias que falta y problemas por historia y línea.
    expect(screen.getByText(/declares stories: docs\/historias\.md/)).toBeTruthy();
    const storyRow = screen.getByText('Expected "### AC-2" (criteria go in order)').closest('div');
    expect(storyRow?.querySelector('dt')?.textContent).toBe('HU-2 · line 7');
    const fileRow = screen.getByText('At most 5 stories are allowed').closest('div');
    expect(fileRow?.querySelector('dt')?.textContent).toBe('(whole file)');
    // La guía del reto propio se abre sola cuando fallan las historias.
    const guide = screen
      .getByText('Own challenge: bring your stories and tests')
      .closest('details');
    expect(guide?.open).toBe(true);
    expect(screen.getAllByText('Fix')).toHaveLength(8);
  });

  it('documents the own challenge with copyable examples (file and inline)', async () => {
    mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
    ]);
    renderSettings();
    const summary = await screen.findByText('Own challenge: bring your stories and tests');
    const guide = summary.closest('details');
    expect(guide?.open).toBe(false);
    if (!guide) throw new Error('no guide');
    fireEvent.click(summary);
    expect(within(guide).getByText('Your stories, AI tests')).toBeTruthy();
    expect(
      within(guide).getByLabelText('hiremind.yml with stories in a file').textContent,
    ).toContain('stories: docs/historias.md');
    expect(within(guide).getByLabelText('Example stories file').textContent).toContain(
      '## HU-1: Reponer el stock de un libro',
    );
    fireEvent.click(within(guide).getByRole('radio', { name: 'In hiremind.yml' }));
    expect(within(guide).getByLabelText('hiremind.yml with inline stories').textContent).toContain(
      '- id: HU-1',
    );
    // Nivel 2: tests ocultos propios, sin IA.
    expect(within(guide).getByText('Your stories, your tests')).toBeTruthy();
    expect(within(guide).getByLabelText('hiremind.yml with your own tests').textContent).toContain(
      'hidden_tests: hiremind-tests',
    );
    expect(within(guide).getByLabelText('Example hidden test (node --test)').textContent).toContain(
      'HU-1 AC-2',
    );
    expect(within(guide).getByText(/is removed from the candidate repo/)).toBeTruthy();
    expect(within(guide).getAllByText('$HIREMIND_REPORT_DIR').length).toBeGreaterThan(0);
  });

  it('shows the level 2 line and the missing hidden tests folder', async () => {
    const ok = connectionResponse();
    const okValidation = ok.enabled ? ok.connection?.lastValidation : null;
    if (!okValidation?.ok) throw new Error('fixture');
    mockSettings([
      {
        method: 'GET',
        path: CONN,
        status: 200,
        body: connectionResponse({
          lastValidation: {
            ...okValidation,
            config: {
              ...okValidation.config,
              stories: 'docs/historias.md',
              hidden_tests: 'hiremind-tests',
              test: 'npm test',
            },
            storyCount: 2,
            hiddenTestFiles: 3,
          },
        }),
      },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
    ]);
    renderSettings();
    const log = await screen.findByRole('log', { name: 'Repository validation result' });
    expect(
      within(log).getByText(
        /own challenge level 2 · 2 stories from your team · 3 test files in hiremind-tests/,
      ),
    ).toBeTruthy();
    cleanup();

    mockSettings([
      {
        method: 'GET',
        path: CONN,
        status: 200,
        body: connectionResponse({
          lastValidation: validationFail([
            { code: 'hidden_tests_missing', path: 'hiremind-tests' },
          ]),
        }),
      },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
    ]);
    renderSettings();
    const failLog = await screen.findByRole('log', { name: 'Repository validation result' });
    expect(within(failLog).getByText('hiremind-tests/ has no files')).toBeTruthy();
    expect(screen.getByText('The hidden tests folder was not found')).toBeTruthy();
    expect(screen.getByText(/declares hidden_tests: hiremind-tests/)).toBeTruthy();
    const guide = screen
      .getByText('Own challenge: bring your stories and tests')
      .closest('details');
    expect(guide?.open).toBe(true);
  });

  it('imports a repository as a template with the keyboard and validates it', async () => {
    const fetch = mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
      {
        method: 'POST',
        path: TEMPLATES,
        status: 201,
        body: template({
          id: UUID(902),
          repo: { id: 12, fullName: 'acme/billing', defaultBranch: 'develop' },
          lastValidation: validationFail(),
        }),
      },
    ]);
    renderSettings();
    const input = await screen.findByRole('combobox', { name: 'Repository' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByText('The template needs changes')).toBeTruthy();
    expect(bodyOf(fetch, 'POST', TEMPLATES)).toEqual({ repoId: 12 });
  });

  it('lists several templates with their status and the cap', async () => {
    mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'GET',
        path: TEMPLATES,
        status: 200,
        body: templateList(null, [
          template(),
          template({
            id: UUID(903),
            repo: { id: 12, fullName: 'acme/billing', defaultBranch: 'develop' },
            lastValidation: validationFail(),
          }),
        ]),
      },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
    ]);
    renderSettings();
    expect(await screen.findByText('2 of 10 templates')).toBeTruthy();
    expect(screen.getAllByText('acme/orders-api').length).toBeGreaterThan(0);
    expect(screen.getAllByText('acme/billing').length).toBeGreaterThan(0);
    expect(screen.getByText('Valid')).toBeTruthy();
    expect(screen.getByText('Needs changes')).toBeTruthy();
    // La conexión ya no pide dónde viven los repos ni un repo base único.
    expect(screen.queryByText('Where candidate repositories live')).toBeNull();
  });

  it('revalidates and removes a template (only after confirming)', async () => {
    const id = UUID(901);
    const fetch = mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
      { method: 'POST', path: `${TEMPLATES}/${id}/revalidate`, status: 200, body: template() },
      { method: 'DELETE', path: `${TEMPLATES}/${id}`, status: 204 },
    ]);
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Revalidate' }));
    expect(await screen.findByText('Template imported')).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${TEMPLATES}/${id}/revalidate`)).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove the template?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go back' }));
    expect(callsTo(fetch, 'DELETE', `${TEMPLATES}/${id}`)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Template removed')).toBeTruthy();
    expect(callsTo(fetch, 'DELETE', `${TEMPLATES}/${id}`)).toBe(1);
  });

  it('disconnects only after confirming', async () => {
    const fetch = mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
      { method: 'DELETE', path: CONN, status: 204 },
    ]);
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect GitHub' }));
    const dialog = screen.getByRole('dialog', { name: 'Disconnect GitHub?' });
    expect(within(dialog).getByText(/HireMind stops reading acme/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(callsTo(fetch, 'DELETE', CONN)).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect GitHub' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByRole('link', { name: /Connect GitHub/ })).toBeTruthy();
    expect(screen.getByText('GitHub disconnected')).toBeTruthy();
    expect(callsTo(fetch, 'DELETE', CONN)).toBe(1);
  });

  it('shows the API error when the OWNER role is missing server-side', async () => {
    mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse() },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
      {
        method: 'POST',
        path: `${TEMPLATES}/${UUID(901)}/revalidate`,
        status: 403,
        body: { error: 'forbidden', message: 'x' },
      },
    ]);
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Revalidate' }));
    expect(await screen.findByText('Only the OWNER can change this integration.')).toBeTruthy();
  });

  it('is read-only for a RECRUITER', async () => {
    const fetch = mockSettings([
      {
        method: 'GET',
        path: CONN,
        status: 200,
        body: connectionResponse(),
      },
    ]);
    renderSettings('RECRUITER');
    expect(await screen.findByText('acme/orders-api')).toBeTruthy();
    expect(screen.getByText(/Only the OWNER can change this integration/)).toBeTruthy();
    expect(screen.getByText('Only the OWNER can import or remove templates.')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('radio', { name: /organization/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revalidate' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disconnect GitHub' })).toBeNull();
    // Ni siquiera pide la lista de repos.
    expect(callsTo(fetch, 'GET', REPOS_PAGE_1)).toBe(0);
  });

  it('explains how to recover a suspended or revoked installation', async () => {
    mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse({ status: 'SUSPENDED' }) },
    ]);
    const { unmount } = renderSettings();
    expect(await screen.findByText('Suspended')).toBeTruthy();
    expect(screen.getByText(/choose “Unsuspend”/)).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revalidate' })).toBeNull();
    unmount();

    mockSettings([
      { method: 'GET', path: CONN, status: 200, body: connectionResponse({ status: 'REVOKED' }) },
    ]);
    renderSettings();
    expect(await screen.findByText('Revoked')).toBeTruthy();
    expect(screen.getByText(/uninstalled from GitHub/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Disconnect GitHub' })).toBeTruthy();
  });
});

describe('GithubSettings · install callback', () => {
  it('announces a successful connection and strips the flag from the URL', async () => {
    window.history.replaceState(null, '', '/app/settings/github?result=connected');
    mockSettings([
      {
        method: 'GET',
        path: CONN,
        status: 200,
        body: connectionResponse({ repo: null, lastValidation: null }),
      },
      {
        method: 'GET',
        path: REPOS_PAGE_1,
        status: 200,
        body: { items: REPOS, page: 1, hasMore: false },
      },
    ]);
    renderSettings('OWNER', { kind: 'connected' });
    await waitFor(() => {
      expect(
        screen.getAllByRole('status').some((el) => el.textContent?.includes('GitHub connected')),
      ).toBe(true);
    });
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/app/settings/github');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }));
    expect(screen.queryByText('GitHub connected')).toBeNull();
  });

  it('explains a failed installation with a fixed message per reason', async () => {
    window.history.replaceState(
      null,
      '',
      '/app/settings/github?github=error&reason=installation_taken',
    );
    mockSettings([
      { method: 'GET', path: CONN, status: 200, body: { enabled: true, connection: null } },
    ]);
    renderSettings('OWNER', { kind: 'error', reason: 'already_bound' });
    expect(await screen.findByText('GitHub was not connected')).toBeTruthy();
    expect(screen.getByText(/already connected to another HireMind organization/)).toBeTruthy();
    expect(window.location.search).toBe('');
  });
});
