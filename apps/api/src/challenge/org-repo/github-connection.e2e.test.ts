import { randomInt, randomUUID } from 'node:crypto';
import type {
  CandidateChallenge,
  ChallengeDetail,
  GithubConnection,
  GithubConnectionResponse,
  GithubRepoListResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getChallenge,
  lastRunnerRequests,
  postRunnerResult,
  postWebhook,
  pushPayload,
  randomSha,
  setupChallengeCandidate,
} from '../../test/challenge-fixtures.js';
import { createJob } from '../../test/hiring-fixtures.js';
import { repoTarball } from '../../test/tar-builder.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  TEST_ORIGIN,
  type TestApp,
} from '../../test/test-app.js';
import { TEST_DB, withPg } from '../../test/test-db.js';
import { CLOSE_CHALLENGE_JOB } from '../candidate-challenge.service.js';
import { hiddenTestNames } from '../challenge-validation.js';
import { FAKE_DEFAULT_INSTALLATION } from '../github/fake-github.gateway.js';
import { loadSampleOrgRepoChallenge } from './org-repo-snapshot.service.js';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  if (res.status !== status) {
    throw new Error(`expected ${String(status)}, got ${String(res.status)}: ${text}`);
  }
  return (text === '' ? null : JSON.parse(text)) as T;
}

const VALID_YML = [
  'version: 1',
  'runtime: node22',
  'install: npm ci',
  'start: npm start',
  'port: 3000',
  'health: /health',
].join('\n');

const REPO_FILES = {
  'hiremind.yml': VALID_YML,
  'package.json': '{"name":"acme-api","scripts":{"start":"node src/server.js"}}',
  'README.md': '# Acme API',
  'src/server.js': 'console.log("acme");',
};

interface FakeRepo {
  installationId: number;
  owner: string;
  id: number;
  fullName: string;
  sha: string;
}

describe('F4.6 company repo via the GitHub App (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      env: {
        GITHUB_APP_SLUG: 'hiremind-test',
        GITHUB_APP_CLIENT_ID: 'Iv1.testclientid',
        GITHUB_APP_CLIENT_SECRET: 'test-only-client-secret-0000',
        CHALLENGE_GEN_SOURCE: 'fixture',
      },
    });
  });

  afterAll(async () => {
    await t.close();
  });

  /** Instalación nueva con un repo propio (válido o con el hiremind.yml dado). */
  function fakeInstallation(owner: string, yml: string | null = VALID_YML): FakeRepo {
    const installationId = randomInt(1_000_000, 900_000_000);
    const id = randomInt(1_000_000, 900_000_000);
    const fullName = `${owner}/api-${String(id)}`;
    const sha = randomSha();
    t.github.installationRepos.set(installationId, [
      { id, fullName, private: true, defaultBranch: 'main' },
    ]);
    t.github.branchHeads.set(`${fullName.toLowerCase()}#main`, sha);
    if (yml !== null)
      t.github.fileContents.set(`${fullName.toLowerCase()}@${sha}:hiremind.yml`, yml);
    const files: Record<string, string> = { ...REPO_FILES };
    if (yml === null) delete files['hiremind.yml'];
    else files['hiremind.yml'] = yml;
    t.github.tarballs.set(`${fullName.toLowerCase()}@${sha}`, repoTarball(files));
    return { installationId, owner, id, fullName, sha };
  }

  /** Recorre /install -> GitHub (simulado) -> /setup y devuelve el resultado del redirect. */
  async function install(
    client: HttpClient,
    installationId: number,
    visible: { id: number; accountLogin: string; accountType: 'Organization' | 'User' }[],
    options: { state?: string; setupAction?: string; dropCookie?: boolean } = {},
  ): Promise<string | null> {
    const start = await client.get('/v1/github/install');
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get('location') ?? '');
    expect(location.origin + location.pathname).toBe(
      'https://github.com/apps/hiremind-test/installations/new',
    );
    const state = location.searchParams.get('state') ?? '';
    const cookie = client.cookies.get('hm_gh_state');
    expect(cookie?.attributes).toEqual(
      expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/v1/github']),
    );
    if (options.dropCookie === true) client.cookies.delete('hm_gh_state');
    const code = `code${randomUUID().replaceAll('-', '')}`;
    t.githubUserAuth.codes.set(code, visible);
    const query = new URLSearchParams({
      code,
      installation_id: String(installationId),
      setup_action: options.setupAction ?? 'install',
      state: options.state ?? state,
    });
    const back = await client.get(`/v1/github/setup?${query.toString()}`);
    expect(back.status).toBe(302);
    const target = new URL(back.headers.get('location') ?? '');
    expect(`${target.origin}${target.pathname}`).toBe(`${TEST_ORIGIN}/settings/github`);
    // La cookie de estado es de un solo uso.
    expect(client.cookies.has('hm_gh_state')).toBe(false);
    return target.searchParams.get('result');
  }

  async function connectedOrg(name: string, accountType: 'Organization' | 'User' = 'Organization') {
    const registered = await registerOrg(t.baseUrl, name);
    const owner = registered.client;
    const orgId = registered.session.organization.id;
    const login = `acme-${randomUUID().slice(0, 8)}`;
    const repo = fakeInstallation(login);
    const result = await install(owner, repo.installationId, [
      { id: repo.installationId, accountLogin: login, accountType },
    ]);
    expect(result).toBe('connected');
    return { owner, orgId, repo, userId: registered.session.user.id };
  }

  async function connection(client: HttpClient): Promise<GithubConnectionResponse> {
    return json<GithubConnectionResponse>(await client.get('/v1/github/connection'));
  }

  /** Genera (fixture) sobre el repo de la empresa, valida con el runner falso y publica. */
  async function publishOrgRepoChallenge(
    owner: HttpClient,
    orgId: string,
    jobId: string,
  ): Promise<ChallengeDetail> {
    const generated = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`, {
      source: { kind: 'org_repo' },
    });
    const { id } = await json<ChallengeDetail>(generated, 202);
    await t.queue.drain();
    const runs = lastRunnerRequests(t, id);
    const names = hiddenTestNames((await loadSampleOrgRepoChallenge()).hiddenTests);
    for (const [request, status] of [
      [runs.reference, 'passed'],
      [runs.template, 'failed'],
    ] as const) {
      const posted = await postRunnerResult(t.baseUrl, request.runId, {
        runId: request.runId,
        outcome: 'completed',
        tests: names.map((n) => ({ ...n, status, durationMs: 5 })),
        durationMs: 1_000,
        logTail: 'ok',
      });
      expect(posted.status).toBe(202);
    }
    await t.queue.drain();
    return json<ChallengeDetail>(
      await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/publish`),
    );
  }

  describe('installation (OAuth ownership proof)', () => {
    it('connects the installation the user can see and revokes the user token', async () => {
      const revokedBefore = t.githubUserAuth.revoked.length;
      const { owner, orgId, repo, userId } = await connectedOrg('Gh Happy Org');
      const view = await connection(owner);
      expect(view.enabled).toBe(true);
      expect(view.connection).toMatchObject({
        accountLogin: repo.owner,
        accountType: 'Organization',
        status: 'ACTIVE',
        // Hogar automático: con la conexión ACTIVE de una organización, sus repos viven en ella.
        candidateRepoHome: 'ORG',
        repo: null,
        lastValidation: null,
      });
      expect(t.githubUserAuth.revoked.length).toBe(revokedBefore + 1);
      const audits = await sql<{ actorId: string }>(
        `SELECT "actorId" FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'github.connected'`,
        [orgId],
      );
      expect(audits).toEqual([{ actorId: userId }]);
    });

    it('rejects a wrong or missing state, a cancelled request and an installation the user cannot see', async () => {
      const registered = await registerOrg(t.baseUrl, 'Gh Reject Org');
      const owner = registered.client;
      const repo = fakeInstallation(`acme-${randomUUID().slice(0, 8)}`);
      const visible = [
        { id: repo.installationId, accountLogin: repo.owner, accountType: 'Organization' as const },
      ];
      expect(await install(owner, repo.installationId, visible, { state: 'x'.repeat(43) })).toBe(
        'invalid_state',
      );
      expect(await install(owner, repo.installationId, visible, { dropCookie: true })).toBe(
        'invalid_state',
      );
      expect(await install(owner, repo.installationId, visible, { setupAction: 'request' })).toBe(
        'cancelled',
      );
      // installation_id de la URL que el usuario no administra: no se confía en él.
      expect(
        await install(owner, repo.installationId, [
          { id: repo.installationId + 1, accountLogin: 'other', accountType: 'Organization' },
        ]),
      ).toBe('not_authorized');
      expect((await connection(owner)).connection).toBeNull();
    });

    it('asks for OAuth when the App was already installed (setup_action=update without a code)', async () => {
      const registered = await registerOrg(t.baseUrl, 'Gh Update Org');
      const owner = registered.client;
      const repo = fakeInstallation(`acme-${randomUUID().slice(0, 8)}`);
      const visible = [
        { id: repo.installationId, accountLogin: repo.owner, accountType: 'Organization' as const },
      ];
      const start = await owner.get('/v1/github/install');
      const firstState =
        new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';

      // 1ª vuelta: GitHub "Configure" -> update, sin code. La API pide autorizar en GitHub.
      const update = await owner.get(
        `/v1/github/setup?${new URLSearchParams({
          installation_id: String(repo.installationId),
          setup_action: 'update',
          state: firstState,
        }).toString()}`,
      );
      expect(update.status).toBe(302);
      const authorize = new URL(update.headers.get('location') ?? '');
      expect(authorize.origin + authorize.pathname).toBe(
        'https://github.com/login/oauth/authorize',
      );
      expect(authorize.searchParams.get('client_id')).toBe('Iv1.testclientid');
      expect(authorize.searchParams.get('redirect_uri')).toBe(`${TEST_ORIGIN}/api/v1/github/setup`);
      const secondState = authorize.searchParams.get('state') ?? '';
      expect(secondState).not.toBe(firstState);
      expect(owner.cookies.has('hm_gh_state')).toBe(true);

      // 2ª vuelta: OAuth devuelve code + state, sin installation_id (va firmado en la cookie).
      const code = `code${randomUUID().replaceAll('-', '')}`;
      t.githubUserAuth.codes.set(code, visible);
      const back = await owner.get(
        `/v1/github/setup?${new URLSearchParams({ code, state: secondState }).toString()}`,
      );
      expect(back.headers.get('location')).toBe(`${TEST_ORIGIN}/settings/github?result=connected`);
      expect(owner.cookies.has('hm_gh_state')).toBe(false);
      expect((await connection(owner)).connection?.status).toBe('ACTIVE');
    });

    it('does not loop or accept a swapped installation on the OAuth round', async () => {
      const registered = await registerOrg(t.baseUrl, 'Gh Update Reject Org');
      const owner = registered.client;
      const repo = fakeInstallation(`acme-${randomUUID().slice(0, 8)}`);
      const round = async (): Promise<string> => {
        const start = await owner.get('/v1/github/install');
        const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
        const update = await owner.get(
          `/v1/github/setup?${new URLSearchParams({
            installation_id: String(repo.installationId),
            setup_action: 'update',
            state,
          }).toString()}`,
        );
        return new URL(update.headers.get('location') ?? '').searchParams.get('state') ?? '';
      };
      // Sin code otra vez en la 2ª vuelta: cancelado, no otra redirección a GitHub.
      const again = await owner.get(`/v1/github/setup?state=${await round()}`);
      expect(again.headers.get('location')).toContain('result=cancelled');
      // Un installation_id distinto al firmado: estado inválido.
      const swapped = await owner.get(
        `/v1/github/setup?${new URLSearchParams({
          code: 'codeswapped',
          installation_id: String(repo.installationId + 1),
          state: await round(),
        }).toString()}`,
      );
      expect(swapped.headers.get('location')).toContain('result=invalid_state');
      expect((await connection(owner)).connection).toBeNull();
    });

    it('refuses an installation already bound to another organization', async () => {
      const first = await connectedOrg('Gh Bound Org A');
      const second = await registerOrg(t.baseUrl, 'Gh Bound Org B');
      const result = await install(second.client, first.repo.installationId, [
        {
          id: first.repo.installationId,
          accountLogin: first.repo.owner,
          accountType: 'Organization',
        },
      ]);
      expect(result).toBe('already_bound');
      expect((await connection(second.client)).connection).toBeNull();
      expect((await connection(first.owner)).connection?.status).toBe('ACTIVE');
    });

    it('requires a session for every endpoint except the GitHub callback', async () => {
      const anonymous = new HttpClient(t.baseUrl);
      for (const [method, path] of [
        ['GET', '/v1/github/connection'],
        ['GET', '/v1/github/install'],
        ['GET', '/v1/github/repos'],
        ['PUT', '/v1/github/connection/repo'],
        ['PUT', '/v1/github/connection/home'],
        ['DELETE', '/v1/github/connection'],
      ] as const) {
        const res = await anonymous.request(method, path, method === 'PUT' ? {} : undefined);
        expect(res.status, `${method} ${path}`).toBe(401);
      }
      const callback = await anonymous.get('/v1/github/setup?state=abc');
      expect(callback.status).toBe(302);
      expect(callback.headers.get('location')).toContain('result=invalid_state');
    });
  });

  describe('anti-BOLA', () => {
    it('each organization only sees and changes its own connection', async () => {
      const a = await connectedOrg('Gh Bola A');
      const b = await connectedOrg('Gh Bola B');
      const c = await registerOrg(t.baseUrl, 'Gh Bola C (no connection)');

      // Lectura: cada una ve la suya; C no ve ninguna.
      expect((await connection(a.owner)).connection?.accountLogin).toBe(a.repo.owner);
      expect((await connection(b.owner)).connection?.accountLogin).toBe(b.repo.owner);
      expect((await connection(c.client)).connection).toBeNull();

      // Repos: solo los de la instalación propia.
      const reposB = await json<GithubRepoListResponse>(await b.owner.get('/v1/github/repos'));
      expect(reposB.items.map((r) => r.id)).toEqual([b.repo.id]);
      expect((await c.client.get('/v1/github/repos')).status).toBe(404);

      // Elegir el repo de otra empresa: no existe para la instalación propia.
      expect((await b.owner.put('/v1/github/connection/repo', { repoId: a.repo.id })).status).toBe(
        404,
      );
      expect((await c.client.put('/v1/github/connection/repo', { repoId: a.repo.id })).status).toBe(
        404,
      );
      expect(
        (await c.client.put('/v1/github/connection/home', { candidateRepoHome: 'ORG' })).status,
      ).toBe(404);
      expect((await c.client.delete('/v1/github/connection')).status).toBe(404);

      // B desconecta la suya; la de A sigue intacta.
      expect((await b.owner.delete('/v1/github/connection')).status).toBe(204);
      expect((await connection(b.owner)).connection).toBeNull();
      const stillA = (await connection(a.owner)).connection;
      expect(stillA).toMatchObject({ status: 'ACTIVE', accountLogin: a.repo.owner });

      // RLS: con el rol de la app y la empresa de B en contexto, la fila de A no existe.
      const rows = await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query(`SELECT set_config('app.current_org', $1, true)`, [b.orgId]);
        const result = await pg.query<{ id: string }>(`SELECT id FROM "GithubConnection"`);
        await pg.query('ROLLBACK');
        return result.rows;
      });
      expect(rows).toEqual([]);
    });

    it('lets a RECRUITER read the connection but not change it', async () => {
      const a = await connectedOrg('Gh Roles Org');
      const inv = await a.owner.post(`/v1/orgs/${a.orgId}/invitations`, {
        email: `recruiter-${randomUUID()}@example.test`,
        role: 'RECRUITER',
      });
      const { devOnlyToken } = (await inv.json()) as { devOnlyToken: string };
      const recruiter = new HttpClient(t.baseUrl);
      await recruiter.post('/v1/invitations/accept', {
        token: devOnlyToken,
        name: 'Recruiter',
        password: STRONG_PASSWORD,
      });

      // Lectura permitida.
      expect((await connection(recruiter)).connection?.accountLogin).toBe(a.repo.owner);
      // Escrituras e instalación: solo OWNER.
      expect((await recruiter.get('/v1/github/install')).status).toBe(403);
      expect(
        (await recruiter.put('/v1/github/connection/repo', { repoId: a.repo.id })).status,
      ).toBe(403);
      expect(
        (await recruiter.put('/v1/github/connection/home', { candidateRepoHome: 'HIREMIND' }))
          .status,
      ).toBe(403);
      expect((await recruiter.delete('/v1/github/connection')).status).toBe(403);
      // La conexión sigue intacta.
      expect((await connection(a.owner)).connection).toMatchObject({ status: 'ACTIVE' });
    });

    it('validates the input of every write (whitelist)', async () => {
      const a = await connectedOrg('Gh Input Org');
      for (const body of [{}, { repoId: -1 }, { repoId: 'x' }, { repoId: 1, extra: true }]) {
        expect((await a.owner.put('/v1/github/connection/repo', body)).status).toBe(400);
      }
      for (const body of [{}, { candidateRepoHome: 'ELSEWHERE' }]) {
        expect((await a.owner.put('/v1/github/connection/home', body)).status).toBe(400);
      }
      expect((await a.owner.get('/v1/github/repos?page=0')).status).toBe(400);
      expect((await a.owner.get('/v1/github/repos?page=999')).status).toBe(400);
    });
  });

  describe('repository selection', () => {
    it('stores a valid hiremind.yml and reports an invalid one', async () => {
      const a = await connectedOrg('Gh Select Org');
      const selected = await json<GithubConnection>(
        await a.owner.put('/v1/github/connection/repo', { repoId: a.repo.id }),
      );
      expect(selected.repo).toEqual({
        id: a.repo.id,
        fullName: a.repo.fullName,
        defaultBranch: 'main',
      });
      expect(selected.lastValidation).toMatchObject({
        ok: true,
        commitSha: a.repo.sha,
        config: { runtime: 'node22', port: 3000 },
      });

      // Otro repo de la misma instalación con un hiremind.yml inválido.
      const badId = a.repo.id + 1;
      const badName = `${a.repo.owner}/legacy`;
      const badSha = randomSha();
      t.github.installationRepos.get(a.repo.installationId)?.push({
        id: badId,
        fullName: badName,
        private: true,
        defaultBranch: 'main',
      });
      t.github.branchHeads.set(`${badName}#main`, badSha);
      t.github.fileContents.set(
        `${badName}@${badSha}:hiremind.yml`,
        VALID_YML.replace('node22', 'ruby3'),
      );
      const invalid = await json<GithubConnection>(
        await a.owner.put('/v1/github/connection/repo', { repoId: badId }),
      );
      expect(invalid.lastValidation).toMatchObject({
        ok: false,
        issues: [{ code: 'unsupported_runtime', runtime: 'ruby3' }],
      });

      // Sin repo válido no se genera.
      const job = await createJob(a.owner, a.orgId, { title: 'Invalid repo job' });
      const res = await a.owner.post(`/v1/orgs/${a.orgId}/jobs/${job.id}/challenge/generate`, {
        source: { kind: 'org_repo' },
      });
      expect(res.status).toBe(409);
    });

    it('the home is automatic: a personal account stays on HireMind and the old endpoint changes nothing', async () => {
      const user = await connectedOrg('Gh Personal Account Org', 'User');
      expect((await connection(user.owner)).connection?.candidateRepoHome).toBe('HIREMIND');
      const res = await user.owner.put('/v1/github/connection/home', { candidateRepoHome: 'ORG' });
      expect(res.status).toBe(200);
      expect((await res.json()) as GithubConnection).toMatchObject({
        candidateRepoHome: 'HIREMIND',
      });
    });
  });

  describe('generation, publication and candidate repos', () => {
    it('generates on the company snapshot and provisions candidate repos in both homes', async () => {
      // Cuenta personal: la App no crea repos con token de instalación, el repo va a HireMind.
      const a = await connectedOrg('Gh Flow Org', 'User');
      await json(await a.owner.put('/v1/github/connection/repo', { repoId: a.repo.id }));

      // --- HIREMIND home ---
      const first = await setupChallengeCandidate(t, a.owner, a.orgId, { publish: false });
      const published = await publishOrgRepoChallenge(a.owner, a.orgId, first.jobId);
      expect(published.status).toBe('PUBLISHED');
      expect(published.source).toEqual({
        kind: 'org_repo',
        repoFullName: a.repo.fullName,
        commitSha: a.repo.sha,
        runtime: 'node22',
        level: 'ai',
      });
      expect(published.promptVersion).toBe('fixture:sample-org-repo');
      expect(t.ai.calls.filter((c) => c.task === 'challenge_gen_org_repo')).toHaveLength(0);
      // El runner recibe el snapshot (instalación de la empresa) y el hiremind.yml fijado.
      const runs = lastRunnerRequests(t, published.id);
      expect(runs.reference.orgRepo).toEqual({
        runtime: 'node22',
        config: expect.objectContaining({ start: 'npm start' }) as unknown,
        source: {
          installationId: a.repo.installationId,
          repoFullName: a.repo.fullName,
          commitSha: a.repo.sha,
        },
      });
      expect(runs.template.orgRepo?.source.commitSha).toBe(a.repo.sha);
      // El tarball se bajó con el token de la instalación de la empresa.
      expect(
        t.github.calls.some(
          (c) => c.op === 'downloadTarball' && c.installationId === a.repo.installationId,
        ),
      ).toBe(true);

      const username = `dev-${randomUUID().slice(0, 8)}`;
      await json(await first.candidate.post('/v1/candidate/challenge/github', { username }));
      const view = await json<CandidateChallenge>(
        await first.candidate.post('/v1/candidate/challenge/start'),
      );
      expect(view.status).toBe('IN_PROGRESS');
      const [hmRepo] = await sql<{
        id: string;
        repoFullName: string;
        baseSha: string;
        installationId: string | null;
        owner: string | null;
        repoId: string | null;
      }>(
        `SELECT id, "repoFullName", "baseSha", "installationId", owner, "repoId"
           FROM "CandidateRepo" WHERE "interviewId" = $1`,
        [first.interviewId],
      );
      if (hmRepo === undefined) throw new Error('no repo');
      expect(hmRepo.repoFullName.startsWith(`${t.github.org}/`)).toBe(true);
      expect(hmRepo.installationId).toBeNull();
      expect(hmRepo.owner).toBeNull();
      expect(hmRepo.repoId).not.toBeNull();
      const created = t.github.calls.find(
        (c) => c.op === 'createRepo' && c.repo === hmRepo.repoFullName,
      );
      expect(created?.installationId).toBeUndefined();
      const snapshot = t.github.snapshots.get(hmRepo.repoFullName) ?? [];
      expect(snapshot.map((f) => f.path).sort()).toEqual(
        [...Object.keys(REPO_FILES), 'CHALLENGE.md'].sort(),
      );
      expect(t.github.permissionOf(hmRepo.repoFullName, username)).toBe('push');
      expect(FAKE_DEFAULT_INSTALLATION).toBe(0);

      // Push con otro id de repo (borrado y recreado con el mismo nombre): no cuenta.
      const ghost = await postWebhook(t.baseUrl, 'push', {
        ...pushPayload(hmRepo.repoFullName, randomSha()),
        repository: { id: 1, full_name: hmRepo.repoFullName },
      });
      expect(ghost.status).toBe(204);
      const onTime = randomSha();
      await postWebhook(t.baseUrl, 'push', {
        ...pushPayload(hmRepo.repoFullName, onTime),
        repository: { id: Number(hmRepo.repoId), full_name: hmRepo.repoFullName },
      });
      const pushes = await sql<{ sha: string }>(
        `SELECT sha FROM "PushEvent" WHERE "candidateRepoId" = $1`,
        [hmRepo.id],
      );
      expect(pushes).toEqual([{ sha: onTime }]);

      // --- ORG home: el repo del candidato vive en la organización de la empresa ---
      const o = await connectedOrg('Gh Flow Org Home');
      await json(await o.owner.put('/v1/github/connection/repo', { repoId: o.repo.id }));
      expect((await connection(o.owner)).connection?.candidateRepoHome).toBe('ORG');
      const second = await setupChallengeCandidate(t, o.owner, o.orgId, { publish: false });
      await publishOrgRepoChallenge(o.owner, o.orgId, second.jobId);
      const orgUser = `dev-${randomUUID().slice(0, 8)}`;
      await json(
        await second.candidate.post('/v1/candidate/challenge/github', { username: orgUser }),
      );
      await json(await second.candidate.post('/v1/candidate/challenge/start'));
      const [orgRepo] = await sql<{
        id: string;
        repoFullName: string;
        installationId: string | null;
        owner: string | null;
        repoId: string | null;
      }>(
        `SELECT id, "repoFullName", "installationId", owner, "repoId"
           FROM "CandidateRepo" WHERE "interviewId" = $1`,
        [second.interviewId],
      );
      if (orgRepo === undefined) throw new Error('no repo');
      expect(orgRepo.repoFullName.startsWith(`${o.repo.owner}/`)).toBe(true);
      expect(orgRepo.installationId).toBe(String(o.repo.installationId));
      expect(orgRepo.owner).toBe(o.repo.owner);
      const orgCalls = t.github.calls.filter((c) => 'repo' in c && c.repo === orgRepo.repoFullName);
      expect(new Set(orgCalls.map((c) => c.op))).toEqual(
        new Set(['createRepo', 'pushSnapshot', 'addCollaborator', 'ensureBranch', 'protectBranch']),
      );
      expect(orgCalls.every((c) => c.installationId === o.repo.installationId)).toBe(true);

      // Push sin la instalación de la empresa: no cuenta. Con ella, sí.
      const orgPayload = (sha: string, installationId?: number) => ({
        ...pushPayload(orgRepo.repoFullName, sha),
        repository: { id: Number(orgRepo.repoId), full_name: orgRepo.repoFullName },
        ...(installationId === undefined ? {} : { installation: { id: installationId } }),
      });
      await postWebhook(t.baseUrl, 'push', orgPayload(randomSha()));
      await postWebhook(t.baseUrl, 'push', orgPayload(randomSha(), o.repo.installationId + 7));
      const submitted = randomSha();
      await postWebhook(t.baseUrl, 'push', orgPayload(submitted, o.repo.installationId));
      const orgPushes = await sql<{ sha: string }>(
        `SELECT sha FROM "PushEvent" WHERE "candidateRepoId" = $1`,
        [orgRepo.id],
      );
      expect(orgPushes).toEqual([{ sha: submitted }]);

      // Vence el plazo: el cierre revoca la escritura en ambos repos, cada uno con su instalación.
      for (const repo of [hmRepo, orgRepo]) {
        await sql(
          `UPDATE "CandidateRepo" SET "startedAt" = now() - interval '2 hours',
             "deadlineAt" = now() - interval '1 second' WHERE id = $1`,
          [repo.id],
        );
      }
      await t.queue.fireScheduled(CLOSE_CHALLENGE_JOB);
      await t.queue.drain();
      expect(t.github.permissionOf(hmRepo.repoFullName, username)).toBe('pull');
      expect(t.github.permissionOf(orgRepo.repoFullName, orgUser)).toBe('pull');
      const revoke = t.github.calls.find(
        (c) => c.op === 'setCollaboratorPermission' && c.repo === orgRepo.repoFullName,
      );
      expect(revoke?.installationId).toBe(o.repo.installationId);
      const hmRevoke = t.github.calls.find(
        (c) => c.op === 'setCollaboratorPermission' && c.repo === hmRepo.repoFullName,
      );
      expect(hmRevoke?.installationId).toBeUndefined();

      // La calificación manda al runner el repo de la empresa con su instalación y el contrato.
      const grade = t.runner.requests.find(
        (r) =>
          r.purpose === 'GRADE' &&
          r.workspace.kind === 'repo' &&
          r.workspace.fullName === orgRepo.repoFullName,
      );
      expect(grade?.workspace).toMatchObject({ installationId: o.repo.installationId });
      expect(grade?.orgRepo).toMatchObject({
        runtime: 'node22',
        source: { installationId: o.repo.installationId, commitSha: o.repo.sha },
      });
    });
  });

  describe('installation webhooks', () => {
    it('revokes on uninstall (generation blocked), suspends and unsuspends', async () => {
      const a = await connectedOrg('Gh Webhook Org');
      await json(await a.owner.put('/v1/github/connection/repo', { repoId: a.repo.id }));
      const installation = { id: a.repo.installationId, account: { login: a.repo.owner } };

      await postWebhook(t.baseUrl, 'installation', { action: 'suspend', installation });
      expect((await connection(a.owner)).connection?.status).toBe('SUSPENDED');
      await postWebhook(t.baseUrl, 'installation', { action: 'unsuspend', installation });
      expect((await connection(a.owner)).connection?.status).toBe('ACTIVE');

      // Repo quitado de la instalación: queda marcado como no accesible.
      await postWebhook(t.baseUrl, 'installation_repositories', {
        action: 'removed',
        installation,
        repositories_removed: [{ id: a.repo.id, full_name: a.repo.fullName }],
      });
      expect((await connection(a.owner)).connection?.lastValidation).toMatchObject({
        ok: false,
        issues: [{ code: 'not_accessible' }],
      });

      // Firma inválida: no cambia nada.
      const forged = await postWebhook(
        t.baseUrl,
        'installation',
        { action: 'deleted', installation },
        { secret: 'not-the-secret' },
      );
      expect(forged.status).toBe(401);
      expect((await connection(a.owner)).connection?.status).toBe('ACTIVE');

      await postWebhook(t.baseUrl, 'installation', { action: 'deleted', installation });
      expect((await connection(a.owner)).connection?.status).toBe('REVOKED');
      // unsuspend no reactiva una instalación borrada.
      await postWebhook(t.baseUrl, 'installation', { action: 'unsuspend', installation });
      expect((await connection(a.owner)).connection?.status).toBe('REVOKED');

      const job = await createJob(a.owner, a.orgId, { title: 'Revoked repo job' });
      const res = await a.owner.post(`/v1/orgs/${a.orgId}/jobs/${job.id}/challenge/generate`, {
        source: { kind: 'org_repo' },
      });
      expect(res.status).toBe(409);
      expect((await a.owner.get('/v1/github/repos')).status).toBe(409);

      const audits = await sql<{ action: string }>(
        `SELECT action FROM "AuditLog" WHERE "organizationId" = $1 AND action LIKE 'github.%'
           ORDER BY "createdAt"`,
        [a.orgId],
      );
      expect(audits.map((r) => r.action)).toEqual([
        'github.connected',
        'github.repo_selected',
        'github.installation_suspend',
        'github.installation_unsuspend',
        'github.repo_removed',
        'github.installation_deleted',
      ]);
    });

    it('ignores installations that belong to nobody', async () => {
      const res = await postWebhook(t.baseUrl, 'installation', {
        action: 'deleted',
        installation: { id: 123_456_789_012 },
      });
      expect(res.status).toBe(204);
    });
  });

  it('keeps the builtin generation working with an empty body', async () => {
    const a = await connectedOrg('Gh Builtin Org');
    const job = await createJob(a.owner, a.orgId, { title: 'Builtin job' });
    const res = await a.owner.post(`/v1/orgs/${a.orgId}/jobs/${job.id}/challenge/generate`);
    expect(res.status).toBe(202);
    await t.queue.drain();
    const detail = await getChallenge(a.owner, a.orgId, job.id);
    expect(detail.source).toEqual({ kind: 'builtin' });
    const bad = await a.owner.post(`/v1/orgs/${a.orgId}/jobs/${job.id}/challenge/generate`, {
      source: { kind: 'org_repo', repoId: 5 },
    });
    expect(bad.status).toBe(400);
  });
});
