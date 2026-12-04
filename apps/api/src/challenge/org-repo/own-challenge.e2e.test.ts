import { randomInt, randomUUID } from 'node:crypto';
import type { StructuredRequest } from '@hiremind/ai';
import {
  parseOwnStoriesMarkdown,
  type ChallengeDetail,
  type GithubConnection,
  type UserStory,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lastRunnerRequests, randomSha } from '../../test/challenge-fixtures.js';
import { createJob } from '../../test/hiring-fixtures.js';
import { repoTarball } from '../../test/tar-builder.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  TEST_ORIGIN,
  type TestApp,
} from '../../test/test-app.js';
import { loadSampleOrgRepoChallenge } from './org-repo-snapshot.service.js';

/**
 * Reto propio (F4.6) de punta a punta con la GitHub App y el runner falsos. Nivel 1: HUs de la
 * empresa (markdown del repo o en línea) usadas tal cual; la IA (falsa, nunca la de pago) solo
 * escribe tests, o falla de forma controlada si una HU no se puede probar.
 */

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  if (res.status !== status) {
    throw new Error(`expected ${String(status)}, got ${String(res.status)}: ${text}`);
  }
  return (text === '' ? null : JSON.parse(text)) as T;
}

const BASE_YML = [
  'version: 1',
  'runtime: node22',
  'install: npm ci',
  'start: npm start',
  'port: 3000',
  'health: /health',
].join('\n');
const STORIES_PATH = 'docs/historias.md';
const OWN_YML = `${BASE_YML}\nstories: ${STORIES_PATH}`;

/** Markdown con la misma forma que la muestra del runner (3 HUs con 3, 4 y 3 criterios). */
function storiesMarkdown(criteria: readonly number[] = [3, 4, 3]): string {
  return [
    '# Historias del equipo de inventario',
    '',
    ...criteria.flatMap((count, i) => [
      `## HU-${String(i + 1)}: Historia propia número ${String(i + 1)}`,
      `Como encargada del inventario quiero la mejora ${String(i + 1)} para trabajar más rápido.`,
      '',
      ...Array.from({ length: count }, (_, j) => [
        `### AC-${String(j + 1)}`,
        `- Dado: el estado inicial ${String(j + 1)}`,
        `- Cuando: hago la acción ${String(j + 1)}`,
        `- Entonces: veo el resultado ${String(j + 1)} de la HU-${String(i + 1)}`,
        '',
      ]).flat(),
    ]),
  ].join('\n');
}

function parsed(markdown: string): UserStory[] {
  const result = parseOwnStoriesMarkdown(markdown);
  if (!result.ok) throw new Error('invalid test markdown');
  return result.stories;
}

interface FakeRepo {
  installationId: number;
  id: number;
  fullName: string;
  sha: string;
}

describe('own challenge · level 1 (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      env: {
        GITHUB_APP_SLUG: 'hiremind-test',
        GITHUB_APP_CLIENT_ID: 'Iv1.testclientid',
        GITHUB_APP_CLIENT_SECRET: 'test-only-client-secret-0000',
      },
    });
  });

  afterAll(async () => {
    await t.close();
  });

  /** Publica un commit nuevo del repo (HEAD) con estos archivos. */
  function pushCommit(repo: FakeRepo, files: Record<string, string>): void {
    repo.sha = randomSha();
    t.github.branchHeads.set(`${repo.fullName.toLowerCase()}#main`, repo.sha);
    for (const [path, content] of Object.entries(files)) {
      t.github.fileContents.set(`${repo.fullName.toLowerCase()}@${repo.sha}:${path}`, content);
    }
    t.github.tarballs.set(`${repo.fullName.toLowerCase()}@${repo.sha}`, repoTarball(files));
  }

  async function connectedOrg(name: string, files: Record<string, string>) {
    const registered = await registerOrg(t.baseUrl, name);
    const owner = registered.client;
    const orgId = registered.session.organization.id;
    const login = `acme-${randomUUID().slice(0, 8)}`;
    const installationId = randomInt(1_000_000, 900_000_000);
    const id = randomInt(1_000_000, 900_000_000);
    const repo: FakeRepo = { installationId, id, fullName: `${login}/api-${String(id)}`, sha: '' };
    t.github.installationRepos.set(installationId, [
      { id, fullName: repo.fullName, private: true, defaultBranch: 'main' },
    ]);
    pushCommit(repo, files);
    await connect(owner, installationId, login);
    return { owner, orgId, repo };
  }

  async function connect(client: HttpClient, installationId: number, login: string) {
    const start = await client.get('/v1/github/install');
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const code = `code${randomUUID().replaceAll('-', '')}`;
    t.githubUserAuth.codes.set(code, [
      { id: installationId, accountLogin: login, accountType: 'Organization' },
    ]);
    const query = new URLSearchParams({
      code,
      installation_id: String(installationId),
      setup_action: 'install',
      state,
    });
    const back = await client.get(`/v1/github/setup?${query.toString()}`);
    const target = new URL(back.headers.get('location') ?? '');
    expect(`${target.origin}${target.pathname}`).toBe(`${TEST_ORIGIN}/settings/github`);
    expect(target.searchParams.get('result')).toBe('connected');
  }

  async function select(owner: HttpClient, repoId: number): Promise<GithubConnection> {
    return json<GithubConnection>(await owner.put('/v1/github/connection/repo', { repoId }));
  }

  async function generate(owner: HttpClient, orgId: string, jobId: string) {
    const res = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`, {
      source: { kind: 'org_repo' },
    });
    const { id } = await json<ChallengeDetail>(res, 202);
    await t.queue.drain();
    const detail = await json<ChallengeDetail>(
      await owner.get(`/v1/orgs/${orgId}/jobs/${jobId}/challenge`),
    );
    return { id, detail };
  }

  const repoFiles = (extra: Record<string, string> = {}) => ({
    'hiremind.yml': OWN_YML,
    'package.json': '{"name":"acme-api","scripts":{"start":"node src/server.js"}}',
    'src/server.js': 'console.log("acme");',
    ...extra,
  });

  it('validates the stories file when the repo is selected (missing, invalid, valid)', async () => {
    const a = await connectedOrg('Own Stories Validation Org', repoFiles());
    const missing = await select(a.owner, a.repo.id);
    expect(missing.lastValidation).toMatchObject({
      ok: false,
      issues: [{ code: 'stories_missing', path: STORIES_PATH }],
    });

    pushCommit(
      a.repo,
      repoFiles({ [STORIES_PATH]: storiesMarkdown().replace('### AC-2', '### AC-7') }),
    );
    const invalid = await select(a.owner, a.repo.id);
    expect(invalid.lastValidation).toMatchObject({
      ok: false,
      issues: [
        {
          code: 'stories_invalid',
          path: STORIES_PATH,
          issues: [
            expect.objectContaining({
              story: 'HU-1',
              message: 'Expected "### AC-2" (criteria go in order)',
            }),
          ],
        },
      ],
    });

    pushCommit(a.repo, repoFiles({ [STORIES_PATH]: storiesMarkdown() }));
    const valid = await select(a.owner, a.repo.id);
    expect(valid.lastValidation).toMatchObject({ ok: true, storyCount: 3 });
  });

  it('uses the company stories verbatim; the AI only writes the tests', async () => {
    const markdown = storiesMarkdown();
    const a = await connectedOrg('Own Stories Flow Org', repoFiles({ [STORIES_PATH]: markdown }));
    await select(a.owner, a.repo.id);
    const sample = await loadSampleOrgRepoChallenge();
    const seen: StructuredRequest<unknown>[] = [];
    t.ai.respond('challenge_gen_org_repo', (request) => {
      seen.push(request);
      return {
        verdict: 'testable',
        untestable: [],
        title: 'Inventario propio',
        businessContext: sample.businessContext,
        contract: sample.contract,
        hiddenTests: sample.hiddenTests,
        referenceSolution: sample.referenceSolution,
      };
    });
    const job = await createJob(a.owner, a.orgId, { title: 'Own stories job' });
    const { id, detail } = await generate(a.owner, a.orgId, job.id);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.promptRef).toBe('test-org-repo-story-tests@1');
    expect(seen[0]?.user).toContain('HU-2:Historia propia número 2');
    expect(detail.status).toBe('VALIDATING');
    expect(detail.stories).toEqual(parsed(markdown));
    expect(detail.title).toBe('Inventario propio');
    expect(detail.promptVersion).toBe('test-org-repo-story-tests@1');
    expect(detail.source).toMatchObject({ kind: 'org_repo', level: 'own_stories' });
    // Mismo pipeline de validación que el reto de la IA: referencia y plantilla en el sandbox.
    const runs = lastRunnerRequests(t, id);
    expect(runs.reference.orgRepo?.config.stories).toBe(STORIES_PATH);
    expect(runs.template.orgRepo?.source.commitSha).toBe(a.repo.sha);
  });

  it('accepts inline stories in hiremind.yml', async () => {
    const yml = [
      BASE_YML,
      'stories:',
      '  - id: HU-1',
      '    title: Reponer stock',
      '    description: Como encargada quiero sumar unidades al stock de un libro.',
      '    difficulty: EASY',
      '    criteria:',
      '      - given: existe el libro 1 con stock 5',
      '        when: POST /books/1/restock con quantity 3',
      '        then: responde 200 con stock 8',
    ].join('\n');
    const a = await connectedOrg('Own Inline Stories Org', repoFiles({ 'hiremind.yml': yml }));
    const selected = await select(a.owner, a.repo.id);
    expect(selected.lastValidation).toMatchObject({ ok: true, storyCount: 1 });
    t.ai.respond('challenge_gen_org_repo', () => ({
      verdict: 'untestable',
      untestable: [
        { storyKey: 'HU-1', reason: 'No dice qué responde si la cantidad es negativa o cero.' },
        { storyKey: 'HU-4', reason: 'Una historia que no existe no debe aparecer.' },
      ],
      title: 'Inventario',
      businessContext: 'Una librería necesita mantener su inventario al día con los proveedores.',
      contract: [],
      hiddenTests: [],
      referenceSolution: [],
    }));
    const job = await createJob(a.owner, a.orgId, { title: 'Inline stories job' });
    const { id, detail } = await generate(a.owner, a.orgId, job.id);
    // Falla controlada, sin reintentos ni corridas del runner, con el motivo por HU.
    expect(detail.status).toBe('FAILED');
    expect(detail.failureReason).toBe('stories_untestable');
    expect(detail.failureDetail).toEqual([
      { storyKey: 'HU-1', message: 'No dice qué responde si la cantidad es negativa o cero.' },
    ]);
    expect(detail.attempt).toBe(1);
    expect(t.runner.requests.some((r) => r.challengeId === id)).toBe(false);
  });

  it('fails in a controlled way when the stories file at the pinned commit is unusable', async () => {
    const a = await connectedOrg(
      'Own Stories Broken Org',
      repoFiles({ [STORIES_PATH]: storiesMarkdown() }),
    );
    await select(a.owner, a.repo.id);
    // El snapshot del mismo commit trae otro contenido (p. ej. LFS o un archivo enorme): nunca
    // se adivina, falla con el detalle para la empresa.
    t.github.tarballs.set(
      `${a.repo.fullName.toLowerCase()}@${a.repo.sha}`,
      repoTarball(repoFiles({ [STORIES_PATH]: '## HU-1: x' })),
    );
    const before = t.ai.calls.length;
    const job = await createJob(a.owner, a.orgId, { title: 'Broken stories job' });
    const { detail } = await generate(a.owner, a.orgId, job.id);
    expect(detail.status).toBe('FAILED');
    expect(detail.failureReason).toBe('own_stories_invalid');
    expect(detail.failureDetail?.[0]).toMatchObject({ storyKey: 'HU-1' });
    expect(t.ai.calls.length).toBe(before);
  });
});
