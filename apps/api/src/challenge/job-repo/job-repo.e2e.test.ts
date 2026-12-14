import { randomInt, randomUUID } from 'node:crypto';
import type {
  CandidateChallenge,
  ChallengeDetail,
  GithubRepoListResponse,
  GithubTemplate,
  GithubTemplateListResponse,
  JobRepoView,
  VacancyFilesResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getChallenge,
  lastRunnerRequests,
  postRunnerResult,
  randomSha,
  runnerResult,
  sampleGeneratedChallenge,
  SAMPLE_REFERENCE_MARKER,
  SAMPLE_TEST_CODE_MARKER,
  setupChallengeCandidate,
} from '../../test/challenge-fixtures.js';
import { createJob } from '../../test/hiring-fixtures.js';
import { repoTarball } from '../../test/tar-builder.js';
import { createTestApp, registerOrg, type HttpClient, type TestApp } from '../../test/test-app.js';
import { GitHubError } from '../github/github.gateway.js';

/**
 * Repositorio de la vacante en la organización de la empresa y biblioteca de plantillas, de punta
 * a punta con la GitHub App y el runner falsos (nunca GitHub ni IA reales).
 */

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  if (res.status !== status) {
    throw new Error(`expected ${String(status)}, got ${String(res.status)}: ${text}`);
  }
  return (text === '' ? null : JSON.parse(text)) as T;
}

const TEMPLATE_FILES = {
  'package.json': '{"name":"template","scripts":{"start":"node src/server.js"}}',
  'README.md': '# Template',
  'src/server.js': 'console.log("template");',
};
const VALID_YML = [
  'version: 1',
  'runtime: node22',
  'install: npm ci',
  'start: npm start',
  'port: 3000',
  'health: /health',
].join('\n');

describe('vacancy repository and template library (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      env: {
        GITHUB_APP_SLUG: 'hiremind-test',
        GITHUB_APP_CLIENT_ID: 'Iv1.testclientid',
        GITHUB_APP_CLIENT_SECRET: 'test-only-client-secret-0000',
      },
    });
    // Plantilla curada de HireMind (se baja con la instalación por defecto).
    const sha = randomSha();
    const repo = `${t.github.org}/template-api`.toLowerCase();
    t.github.branchHeads.set(`${repo}#main`, sha);
    t.github.tarballs.set(`${repo}@${sha}`, repoTarball(TEMPLATE_FILES, 'template-api-abc1234'));
  });

  afterAll(async () => {
    await t.close();
  });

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
    expect(new URL(back.headers.get('location') ?? '').searchParams.get('result')).toBe(
      'connected',
    );
  }

  /** Empresa con su organización de GitHub conectada y estos repos visibles para la instalación. */
  async function connectedOrg(name: string, repoNames: string[] = [], login?: string) {
    const registered = await registerOrg(t.baseUrl, name);
    const owner = registered.client;
    const orgId = registered.session.organization.id;
    const account = login ?? `acme-${randomUUID().slice(0, 8)}`;
    const installationId = randomInt(1_000_000, 900_000_000);
    const repos = repoNames.map((repoName) => {
      const id = randomInt(1_000_000, 900_000_000);
      const fullName = `${account}/${repoName}`;
      const sha = randomSha();
      const lower = fullName.toLowerCase();
      t.github.branchHeads.set(`${lower}#main`, sha);
      t.github.fileContents.set(`${lower}@${sha}:hiremind.yml`, VALID_YML);
      t.github.tarballs.set(
        `${lower}@${sha}`,
        repoTarball({ 'hiremind.yml': VALID_YML, 'package.json': '{}', 'src/a.js': '1' }),
      );
      return { id, fullName, sha };
    });
    t.github.installationRepos.set(
      installationId,
      repos.map((r) => ({ id: r.id, fullName: r.fullName, private: true, defaultBranch: 'main' })),
    );
    await connect(owner, installationId, account);
    return { owner, orgId, account, installationId, repos };
  }

  /** Genera y valida (runner falso) el reto de la vacante; deja el reto en READY_FOR_REVIEW. */
  async function validate(
    owner: HttpClient,
    orgId: string,
    jobId: string,
    title = 'Task tracker API',
  ): Promise<ChallengeDetail> {
    const challenge = { ...sampleGeneratedChallenge(), title };
    t.ai.respond('challenge_gen', () => challenge);
    const generated = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`);
    const { id } = await json<ChallengeDetail>(generated, 202);
    await t.queue.drain();
    const runs = lastRunnerRequests(t, id);
    for (const [request, mode] of [
      [runs.reference, 'all_pass'],
      [runs.template, 'all_fail'],
    ] as const) {
      const res = await postRunnerResult(
        t.baseUrl,
        request.runId,
        runnerResult(request, mode, challenge),
      );
      expect(res.status).toBe(202);
    }
    await t.queue.drain();
    return getChallenge(owner, orgId, jobId);
  }

  const publish = (owner: HttpClient, orgId: string, jobId: string) =>
    owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/publish`);

  const vacancyOps = (op: string) => t.github.calls.filter((c) => c.op === op);

  it('without a GitHub connection nothing is created and the detail has no vacancy repository', async () => {
    const registered = await registerOrg(t.baseUrl, 'No Connection Org');
    const orgId = registered.session.organization.id;
    const job = await createJob(registered.client, orgId, { title: 'Plain Job' });
    const before = vacancyOps('pushSnapshot').length + vacancyOps('createRepo').length;
    const detail = await validate(registered.client, orgId, job.id);
    expect(detail.vacancyRepo ?? null).toBeNull();
    expect((await publish(registered.client, orgId, job.id)).status).toBe(200);
    expect(vacancyOps('pushSnapshot').length + vacancyOps('createRepo').length).toBe(before);
    // Reintentar no aplica sin conexión.
    const retry = await registered.client.post(
      `/v1/orgs/${orgId}/jobs/${job.id}/challenge/repository/retry`,
    );
    expect(retry.status).toBe(409);
  });

  it('creates one repository per vacancy with exactly the candidate-visible tree', async () => {
    const a = await connectedOrg('Vacancy Repo Org');
    const job = await createJob(a.owner, a.orgId, { title: 'Backend Engineer' });
    const detail = await validate(a.owner, a.orgId, job.id);
    const repo = detail.vacancyRepo as JobRepoView;
    expect(repo.status).toBe('SYNCED');
    expect(repo.fullName).toMatch(
      new RegExp(`^${a.account}/vacancy-backend-engineer-[0-9a-f]{8}$`),
    );

    // Se creó con la instalación de la empresa, nunca en la organización de HireMind.
    const created = t.github.calls.find((c) => c.op === 'createRepo' && c.repo === repo.fullName);
    expect(created?.installationId).toBe(a.installationId);
    const files = t.github.snapshots.get(repo.fullName.toLowerCase()) ?? [];
    expect(files.map((f) => f.path).sort()).toEqual(
      [...Object.keys(TEMPLATE_FILES), 'CHALLENGE.md'].sort(),
    );
    // Nada oculto: ni tests, ni la solución de referencia, ni sus marcadores.
    const joined = files.map((f) => `${f.path}\n${f.content.toString()}`).join('\n');
    expect(joined).not.toContain(SAMPLE_TEST_CODE_MARKER);
    expect(joined).not.toContain(SAMPLE_REFERENCE_MARKER);
    expect(joined).toContain('HU-1');
    expect(joined).toContain('Task tracker API');

    // Publicar no crea otro commit (idempotente) y no cambia el repo.
    const pushes = vacancyOps('pushSnapshot').length;
    expect((await publish(a.owner, a.orgId, job.id)).status).toBe(200);
    expect(vacancyOps('pushSnapshot').length).toBe(pushes);
    const after = (await getChallenge(a.owner, a.orgId, job.id)).vacancyRepo as JobRepoView;
    expect(after.fullName).toBe(repo.fullName);
  });

  it('regenerating updates the same repository with a new commit', async () => {
    const a = await connectedOrg('Vacancy Regenerate Org');
    const job = await createJob(a.owner, a.orgId, { title: 'Data Engineer' });
    const first = (await validate(a.owner, a.orgId, job.id)).vacancyRepo as JobRepoView;
    const created = vacancyOps('createRepo').length;
    const pushes = vacancyOps('pushSnapshot').length;
    const second = (await validate(a.owner, a.orgId, job.id, 'Another take'))
      .vacancyRepo as JobRepoView;
    expect(second.fullName).toBe(first.fullName);
    expect(second.lastSyncedSha).not.toBe(first.lastSyncedSha);
    expect(vacancyOps('pushSnapshot').length).toBe(pushes + 1);
    // El mismo nombre: createRepo es idempotente y no aparece otro repo.
    const sameName = t.github.calls
      .filter((c) => c.op === 'createRepo' && c.repo.startsWith(`${a.account}/`))
      .map((c) => ('repo' in c ? c.repo : ''));
    expect(new Set(sameName).size).toBe(1);
    expect(vacancyOps('createRepo').length).toBeGreaterThanOrEqual(created);
    const files = t.github.snapshots.get(second.fullName.toLowerCase()) ?? [];
    expect(files.find((f) => f.path === 'CHALLENGE.md')?.content.toString()).toContain(
      'Another take',
    );
  });

  it('a GitHub failure never blocks publishing; the status is stored and retry recovers', async () => {
    const a = await connectedOrg('Vacancy Failure Org');
    const job = await createJob(a.owner, a.orgId, { title: 'Ops Engineer' });
    t.github.failNext.set('pushSnapshot', new GitHubError('status_500 raw github message', true));
    const failed = await validate(a.owner, a.orgId, job.id);
    expect(failed.status).toBe('READY_FOR_REVIEW');
    expect(failed.vacancyRepo).toMatchObject({ status: 'FAILED', errorCode: 'github_unavailable' });
    expect(JSON.stringify(failed.vacancyRepo)).not.toContain('raw github message');

    const published = await json<ChallengeDetail>(await publish(a.owner, a.orgId, job.id));
    expect(published.status).toBe('PUBLISHED');
    // El reintento cae en el publicar (idempotente): quedó listo sin intervención o con el botón.
    const retried = await a.owner.post(
      `/v1/orgs/${a.orgId}/jobs/${job.id}/challenge/repository/retry`,
    );
    const view = await json<JobRepoView>(retried);
    expect(view.status).toBe('SYNCED');
    expect(view.errorCode).toBeNull();
  });

  it('serves the read-only viewer from the stored tree, never hidden material, with object-level authorization', async () => {
    const a = await connectedOrg('Vacancy Viewer Org');
    const b = await connectedOrg('Vacancy Viewer Other Org');
    const job = await createJob(a.owner, a.orgId, { title: 'Viewer Job' });
    await validate(a.owner, a.orgId, job.id);
    const base = `/v1/orgs/${a.orgId}/jobs/${job.id}/challenge/repository`;

    const list = await json<VacancyFilesResponse>(await a.owner.get(`${base}/files`));
    expect(list.files.map((f) => f.path).sort()).toEqual(
      [...Object.keys(TEMPLATE_FILES), 'CHALLENGE.md'].sort(),
    );
    expect(list.readme).toContain('HU-1');
    const content = await json<{ content: string }>(
      await a.owner.get(`${base}/file?path=${encodeURIComponent('src/server.js')}`),
    );
    expect(content.content).toContain('template');

    // Solo rutas del árbol guardado: tests ocultos, la referencia, `..` y rutas ajenas dan 404/400.
    const hidden = sampleGeneratedChallenge().hiddenTests[0]?.path ?? 'tests/hidden.test.ts';
    for (const path of [
      hidden,
      'reference/server.js',
      '../secrets',
      '/etc/passwd',
      'tests/hidden.test.ts',
    ]) {
      const res = await a.owner.get(`${base}/file?path=${encodeURIComponent(path)}`);
      expect([400, 404]).toContain(res.status);
    }
    expect((await a.owner.get(`${base}/file`)).status).toBe(400);

    // Anti-BOLA: otra empresa no ve la vacante (ni por su orgId ni por el de la víctima).
    expect((await b.owner.get(`${base}/files`)).status).toBe(403);
    const own = `/v1/orgs/${b.orgId}/jobs/${job.id}/challenge/repository`;
    expect((await b.owner.get(`${own}/files`)).status).toBe(404);
    expect((await b.owner.get(`${own}/file?path=CHALLENGE.md`)).status).toBe(404);
    expect((await b.owner.post(`${own}/retry`)).status).toBe(404);
    expect((await b.owner.post(`${base}/retry`)).status).toBe(403);
  });

  it('candidate repositories live in the company organization once connected', async () => {
    const a = await connectedOrg('Vacancy Candidate Home Org');
    const fixture = await setupChallengeCandidate(t, a.owner, a.orgId);
    const username = `dev-${randomUUID().slice(0, 8)}`;
    await json(await fixture.candidate.post('/v1/candidate/challenge/github', { username }));
    const view = await json<CandidateChallenge>(
      await fixture.candidate.post('/v1/candidate/challenge/start'),
    );
    expect(view.status).toBe('IN_PROGRESS');
    expect(view.repoUrl).toMatch(new RegExp(`^https://github.com/${a.account}/ch-`));
    const fullName = view.repoUrl?.replace('https://github.com/', '') ?? '';
    const files = t.github.snapshots.get(fullName.toLowerCase()) ?? [];
    expect(files.map((f) => f.path).sort()).toEqual(
      [...Object.keys(TEMPLATE_FILES), 'CHALLENGE.md'].sort(),
    );
    const call = t.github.calls.find((c) => c.op === 'createRepo' && c.repo === fullName);
    expect(call?.installationId).toBe(a.installationId);
    expect(t.github.permissionOf(fullName, username)).toBe('push');
  });

  describe('template library', () => {
    it('imports, validates, lists, associates to a vacancy, revalidates and removes', async () => {
      const a = await connectedOrg('Library Org', ['orders-api', 'billing-api']);
      const [first, second] = a.repos;
      if (first === undefined || second === undefined) throw new Error('no repos');
      const imported = await json<GithubTemplate>(
        await a.owner.post('/v1/github/templates', { repoId: first.id }),
        201,
      );
      expect(imported.lastValidation).toMatchObject({ ok: true });
      await json(await a.owner.post('/v1/github/templates', { repoId: second.id }), 201);
      const list = await json<GithubTemplateListResponse>(
        await a.owner.get('/v1/github/templates'),
      );
      expect(list.items.map((i) => i.repo.fullName).sort()).toEqual(
        [first.fullName, second.fullName].sort(),
      );
      // Importar de nuevo el mismo repo no lo duplica.
      await json(await a.owner.post('/v1/github/templates', { repoId: first.id }), 201);
      expect(
        (await json<GithubTemplateListResponse>(await a.owner.get('/v1/github/templates'))).items,
      ).toHaveLength(2);

      // La vacante solo asocia una plantilla ya importada; el reto fija su commit.
      const job = await createJob(a.owner, a.orgId, { title: 'Own base job' });
      const generated = await a.owner.post(
        `/v1/orgs/${a.orgId}/jobs/${job.id}/challenge/generate`,
        {
          source: { kind: 'org_repo', templateId: imported.id },
        },
      );
      const detail = await json<ChallengeDetail>(generated, 202);
      expect(detail.source).toMatchObject({
        kind: 'org_repo',
        repoFullName: first.fullName,
        commitSha: first.sha,
      });

      expect((await a.owner.post(`/v1/github/templates/${imported.id}/revalidate`)).status).toBe(
        200,
      );
      expect((await a.owner.delete(`/v1/github/templates/${imported.id}`)).status).toBe(204);
      expect((await a.owner.delete(`/v1/github/templates/${imported.id}`)).status).toBe(404);
    });

    it('enforces roles, object-level authorization and the whitelist', async () => {
      const a = await connectedOrg('Library Auth Org', ['orders-api']);
      const b = await connectedOrg('Library Auth Other Org', ['other-api']);
      const repoA = a.repos[0];
      const repoB = b.repos[0];
      if (repoA === undefined || repoB === undefined) throw new Error('no repos');
      const tpl = await json<GithubTemplate>(
        await a.owner.post('/v1/github/templates', { repoId: repoA.id }),
        201,
      );
      // Un repo que la instalación de otra empresa ve no existe para esta.
      expect((await a.owner.post('/v1/github/templates', { repoId: repoB.id })).status).toBe(404);
      // La plantilla de A no se ve, revalida, borra ni usa desde B.
      expect(
        (await json<GithubTemplateListResponse>(await b.owner.get('/v1/github/templates'))).items,
      ).toEqual([]);
      expect((await b.owner.post(`/v1/github/templates/${tpl.id}/revalidate`)).status).toBe(404);
      expect((await b.owner.delete(`/v1/github/templates/${tpl.id}`)).status).toBe(404);
      const jobB = await createJob(b.owner, b.orgId, { title: 'Steal job' });
      const steal = await b.owner.post(`/v1/orgs/${b.orgId}/jobs/${jobB.id}/challenge/generate`, {
        source: { kind: 'org_repo', templateId: tpl.id },
      });
      expect(steal.status).toBe(404);
      // Lista blanca de la entrada.
      for (const body of [{}, { repoId: -1 }, { repoId: 1, extra: true }, { repoId: 'x' }]) {
        expect((await a.owner.post('/v1/github/templates', body)).status).toBe(400);
      }
    });

    it('hides HireMind’s internal repositories when the connected organization is its own', async () => {
      const own = await connectedOrg(
        'Library Internal Org',
        ['template-api', 'ch-backend-1234567890', 'vacancy-dev-1234abcd', 'runner', 'my-api'],
        t.github.org,
      );
      const list = await json<GithubRepoListResponse>(await own.owner.get('/v1/github/repos'));
      expect(list.items.map((r) => r.fullName)).toEqual([`${t.github.org}/my-api`]);
      const internal = own.repos[0];
      if (internal === undefined) throw new Error('no repos');
      expect((await own.owner.post('/v1/github/templates', { repoId: internal.id })).status).toBe(
        404,
      );
    });
  });
});
