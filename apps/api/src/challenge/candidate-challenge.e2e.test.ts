import { randomUUID } from 'node:crypto';
import { candidateChallengeSchema, type CandidateChallenge } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  jobIdOf,
  postWebhook,
  publishChallenge,
  pushPayload,
  randomSha,
  setupChallengeCandidate,
  type ChallengeCandidate,
} from '../test/challenge-fixtures.js';
import { setupCandidate } from '../test/behavioral-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { CLOSE_CHALLENGE_JOB } from './candidate-challenge.service.js';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

async function json<T>(res: Response, status = 200): Promise<T> {
  const body: unknown = await res.json();
  if (res.status !== status) {
    throw new Error(
      `expected ${String(status)}, got ${String(res.status)}: ${JSON.stringify(body)}`,
    );
  }
  return body as T;
}

// F5: al cerrarse el reto arranca la calificación en segundo plano, que puede avanzar estos estados.
const CLOSED_INTERVIEW: unknown = expect.stringMatching(/^(GRADING|DEFENSE)$/);
const CLOSED_ROUND: unknown = expect.stringMatching(/^(COMPLETED|EVALUATING|EVALUATED)$/);

describe('candidate challenge flow (e2e)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const registered = await registerOrg(t.baseUrl, 'Candidate Challenge Org');
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  /** Candidato listo, con GitHub registrado y el reto iniciado. Devuelve el repo (minúsculas). */
  async function started(username = `dev-${randomUUID().slice(0, 8)}`) {
    const fixture = await setupChallengeCandidate(t, owner, orgId);
    await json(await fixture.candidate.post('/v1/candidate/challenge/github', { username }));
    const view = await json<CandidateChallenge>(
      await fixture.candidate.post('/v1/candidate/challenge/start'),
    );
    const [repo] = await sql<{ id: string; repoFullName: string; baseSha: string }>(
      `SELECT id, "repoFullName", "baseSha" FROM "CandidateRepo" WHERE "interviewId" = $1`,
      [fixture.interviewId],
    );
    if (repo === undefined) throw new Error('no repo');
    return { ...fixture, view, repo, username };
  }

  /** Mueve el plazo al pasado (como si hubiera vencido) sin tocar los pushes ya recibidos. */
  async function expireDeadline(repoId: string): Promise<void> {
    await sql(
      `UPDATE "CandidateRepo" SET "startedAt" = now() - interval '2 hours',
         "deadlineAt" = now() - interval '1 second' WHERE id = $1`,
      [repoId],
    );
  }

  describe('states and preconditions', () => {
    it('404 without a challenge, LOCKED before the behavioral round ends, READY after', async () => {
      const noChallenge = await setupCandidate(t, owner, orgId);
      expect((await noChallenge.candidate.get('/v1/candidate/challenge')).status).toBe(404);
      const interview = await json<{ challenge: unknown }>(
        await noChallenge.candidate.get('/v1/candidate/interview'),
      );
      expect(interview.challenge).toBeNull();

      const fixture = await setupChallengeCandidate(t, owner, orgId);
      const ready = candidateChallengeSchema.parse(
        await json(await fixture.candidate.get('/v1/candidate/challenge')),
      );
      expect(ready).toMatchObject({ status: 'READY', language: 'es', durationMinutes: 60 });
      expect(ready.title).toBe('Task tracker API');
      // Las HUs y el contrato no se adelantan antes de que corra el reloj.
      expect(ready.stories).toEqual([]);
      expect(ready.contract).toEqual([]);
      const view = await json<{ challenge: unknown }>(
        await fixture.candidate.get('/v1/candidate/interview'),
      );
      expect(view.challenge).toEqual({
        status: 'READY',
        deadlineAt: null,
        challengeType: 'CODE',
        template: 'API',
      });
    });

    it('LOCKED while the behavioral round is pending: start answers 409', async () => {
      const fixture = await setupCandidate(t, owner, orgId);
      await publishChallenge(t, owner, orgId, await jobIdOf(owner, orgId, fixture.interviewId));
      const view = await json<CandidateChallenge>(
        await fixture.candidate.get('/v1/candidate/challenge'),
      );
      expect(view.status).toBe('LOCKED');
      expect(view.title).toBeNull();
      await json(
        await fixture.candidate.post('/v1/candidate/challenge/github', { username: 'octo-dev' }),
      );
      const repos = t.github.calls.filter((c) => c.op === 'createRepoFromTemplate').length;
      const res = await fixture.candidate.post('/v1/candidate/challenge/start');
      expect(res.status).toBe(409);
      expect(t.github.calls.filter((c) => c.op === 'createRepoFromTemplate')).toHaveLength(repos);
    });

    it('validates the GitHub user: 422 when it does not exist, 400 when malformed', async () => {
      const fixture = await setupChallengeCandidate(t, owner, orgId);
      t.github.missingUsers.add('ghost-user');
      const missing = await fixture.candidate.post('/v1/candidate/challenge/github', {
        username: 'ghost-user',
      });
      expect(missing.status).toBe(422);
      expect(await missing.json()).toMatchObject({ error: 'validation_failed' });
      for (const username of ['-bad', 'a'.repeat(40), 'evil/../x', '']) {
        const res = await fixture.candidate.post('/v1/candidate/challenge/github', { username });
        expect(res.status).toBe(400);
      }
      expect((await fixture.candidate.post('/v1/candidate/challenge/start')).status).toBe(409);
    });
  });

  describe('start', () => {
    it('creates the private repo from the template, invites the candidate and starts the clock', async () => {
      const before = Date.now();
      const { view, repo, username, interviewId, candidate } = await started('Ana-Dev');
      expect(view.status).toBe('IN_PROGRESS');
      expect(view.githubUsername).toBe('Ana-Dev');
      expect(view.stories.map((s) => s.key)).toEqual(['HU-1', 'HU-2', 'HU-3']);
      expect(view.contract.length).toBeGreaterThan(0);
      const startedAt = new Date(view.startedAt ?? 0).getTime();
      expect(startedAt).toBeGreaterThanOrEqual(before - 1000);
      expect(new Date(view.deadlineAt ?? 0).getTime() - startedAt).toBe(60 * 60_000);

      const name = repo.repoFullName.split('/')[1] ?? '';
      expect(name).toMatch(/^ch-backend-engineer-[0-9a-f]{10}$/);
      expect(name).not.toContain('ana');
      expect(view.repoUrl).toBe(`https://github.com/${t.github.org}/${name}`);
      const calls = t.github.calls.filter((c) => 'repo' in c && c.repo.endsWith(name));
      const create = t.github.calls.find(
        (c) => c.op === 'createRepoFromTemplate' && c.name === name,
      );
      expect(create).toMatchObject({
        templateRepo: `${t.github.org}/template-api`,
        isPrivate: true,
      });
      const markdown = calls.find((c) => c.op === 'putFile');
      expect(markdown).toMatchObject({ path: 'CHALLENGE.md' });
      if (markdown?.op !== 'putFile') throw new Error('no CHALLENGE.md');
      expect(markdown.content).toContain('## Historias de usuario');
      expect(markdown.content).toContain('HU-1');
      expect(markdown.content).toContain('| POST | `/tasks` |');
      expect(markdown.content).toContain(
        new Date(view.deadlineAt ?? 0).toISOString().slice(0, 16).replace('T', ' '),
      );
      expect(t.github.permissionOf(repo.repoFullName, username)).toBe('push');

      const [state] = await sql<{ status: string; round: string }>(
        `SELECT i.status, r.status AS round FROM "Interview" i JOIN "Round" r
           ON r."interviewId" = i.id AND r.type = 'CHALLENGE' WHERE i.id = $1`,
        [interviewId],
      );
      expect(state).toEqual({ status: 'CHALLENGE', round: 'IN_PROGRESS' });
      const scheduled = t.queue
        .scheduledJobs()
        .filter(
          (j) => j.name === CLOSE_CHALLENGE_JOB && JSON.stringify(j.payload).includes(repo.id),
        );
      expect(scheduled).toHaveLength(1);
      expect(scheduled[0]?.runAt.toISOString()).toBe(view.deadlineAt);

      // Idempotente: otro "Iniciar" no crea otro repo ni mueve el reloj.
      const again = await json<CandidateChallenge>(
        await candidate.post('/v1/candidate/challenge/start'),
      );
      expect(again.startedAt).toBe(view.startedAt);
      expect(
        t.github.calls.filter((c) => c.op === 'createRepoFromTemplate' && c.name === name),
      ).toHaveLength(1);
      // Ya iniciado, el usuario de GitHub no se puede cambiar.
      expect(
        (await candidate.post('/v1/candidate/challenge/github', { username: 'other' })).status,
      ).toBe(409);
    });

    it('retries a half-finished start with the same repo name and answers 503 meanwhile', async () => {
      const fixture = await setupChallengeCandidate(t, owner, orgId);
      await json(
        await fixture.candidate.post('/v1/candidate/challenge/github', { username: 'retry-dev' }),
      );
      const { GitHubError } = await import('./github/github.gateway.js');
      t.github.failNext.set('addCollaborator', new GitHubError('status_502', true));
      const failed = await fixture.candidate.post('/v1/candidate/challenge/start');
      expect(failed.status).toBe(503);
      const view = await json<CandidateChallenge>(
        await fixture.candidate.get('/v1/candidate/challenge'),
      );
      expect(view.status).toBe('READY');
      const ok = await json<CandidateChallenge>(
        await fixture.candidate.post('/v1/candidate/challenge/start'),
      );
      expect(ok.status).toBe('IN_PROGRESS');
      const names = t.github.calls
        .flatMap((c) => (c.op === 'createRepoFromTemplate' ? [c.name] : []))
        .slice(-2);
      expect(names[0]).toBe(names[1]);
    });
  });

  describe('webhook', () => {
    let fixture: Awaited<ReturnType<typeof started>>;

    beforeAll(async () => {
      fixture = await started();
    });

    async function pushes(repoId: string) {
      return sql<{ sha: string; late: boolean; deliveryId: string }>(
        `SELECT sha, late, "deliveryId" FROM "PushEvent" WHERE "candidateRepoId" = $1 ORDER BY "receivedAt"`,
        [repoId],
      );
    }

    it('accepts a valid signature without Origin or cookies and records the push', async () => {
      const sha = randomSha();
      const res = await postWebhook(
        t.baseUrl,
        'push',
        pushPayload(fixture.repo.repoFullName, sha, { commits: 3 }),
      );
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      const rows = await sql<{ sha: string; late: boolean; commitCount: number }>(
        `SELECT sha, late, "commitCount" FROM "PushEvent" WHERE "candidateRepoId" = $1`,
        [fixture.repo.id],
      );
      expect(rows).toEqual([{ sha, late: false, commitCount: 3 }]);
      const view = await json<CandidateChallenge>(
        await fixture.candidate.get('/v1/candidate/challenge'),
      );
      expect(view.pushes).toMatchObject([{ sha, late: false, commitCount: 3 }]);
    });

    it('rejects invalid or missing signatures', async () => {
      const body = pushPayload(fixture.repo.repoFullName, randomSha());
      expect(
        (await postWebhook(t.baseUrl, 'push', body, { secret: 'wrong-secret-value' })).status,
      ).toBe(401);
      expect((await postWebhook(t.baseUrl, 'push', body, { secret: null })).status).toBe(401);
      expect((await postWebhook(t.baseUrl, 'push', body, { signature: 'sha256=zz' })).status).toBe(
        401,
      );
      expect(
        (await postWebhook(t.baseUrl, 'push', body, { signature: `sha1=${'a'.repeat(40)}` }))
          .status,
      ).toBe(401);
      expect(await pushes(fixture.repo.id)).toHaveLength(1);
    });

    it('dedupes replayed deliveries by X-GitHub-Delivery', async () => {
      const delivery = randomUUID();
      const body = pushPayload(fixture.repo.repoFullName, randomSha());
      expect((await postWebhook(t.baseUrl, 'push', body, { delivery })).status).toBe(204);
      expect((await postWebhook(t.baseUrl, 'push', body, { delivery })).status).toBe(204);
      expect((await pushes(fixture.repo.id)).filter((p) => p.deliveryId === delivery)).toHaveLength(
        1,
      );
    });

    it('ignores other repos, branches and events; validates the headers', async () => {
      const count = (await pushes(fixture.repo.id)).length;
      expect(
        (await postWebhook(t.baseUrl, 'push', pushPayload('someone/else', randomSha()))).status,
      ).toBe(204);
      expect(
        (
          await postWebhook(
            t.baseUrl,
            'push',
            pushPayload(fixture.repo.repoFullName, randomSha(), { ref: 'refs/heads/feature' }),
          )
        ).status,
      ).toBe(204);
      expect((await postWebhook(t.baseUrl, 'ping', { zen: 'hi' })).status).toBe(204);
      expect((await postWebhook(t.baseUrl, 'issues', { action: 'opened' })).status).toBe(204);
      expect(
        (
          await postWebhook(
            t.baseUrl,
            'push',
            pushPayload(fixture.repo.repoFullName, randomSha()),
            { delivery: 'not-a-guid' },
          )
        ).status,
      ).toBe(400);
      expect(await pushes(fixture.repo.id)).toHaveLength(count);
    });

    it('rejects every delivery when the webhook secret is not configured', async () => {
      const other = await createTestApp({ env: { GITHUB_WEBHOOK_SECRET: undefined } });
      try {
        const res = await postWebhook(
          other.baseUrl,
          'push',
          pushPayload(fixture.repo.repoFullName, randomSha()),
        );
        expect(res.status).toBe(401);
      } finally {
        await other.close();
      }
    });
  });

  describe('deadline anti-cheat', () => {
    it('late pushes do not count, commit dates are ignored and the last on-time push is submitted', async () => {
      const fixture = await started();
      const name = fixture.repo.repoFullName;
      // El commit de la App (CHALLENGE.md) llega por webhook y nunca cuenta como entrega.
      await postWebhook(t.baseUrl, 'push', pushPayload(name, fixture.repo.baseSha));
      const first = randomSha();
      const onTime = randomSha();
      // Fecha de commit "en el futuro": no importa, cuenta la hora de recepción.
      await postWebhook(
        t.baseUrl,
        'push',
        pushPayload(name, first, { commitDate: '2099-01-01T00:00:00Z' }),
      );
      await postWebhook(t.baseUrl, 'push', pushPayload(name, onTime));
      await expireDeadline(fixture.repo.id);
      // Push tardío con fecha de commit falsificada al pasado: sigue siendo tardío.
      const late = randomSha();
      await postWebhook(
        t.baseUrl,
        'push',
        pushPayload(name, late, { commitDate: '2001-01-01T00:00:00Z' }),
      );
      const rows = await sql<{ sha: string; late: boolean }>(
        `SELECT sha, late FROM "PushEvent" WHERE "candidateRepoId" = $1 ORDER BY "receivedAt"`,
        [fixture.repo.id],
      );
      expect(rows).toEqual([
        { sha: fixture.repo.baseSha, late: false },
        { sha: first, late: false },
        { sha: onTime, late: false },
        { sha: late, late: true },
      ]);

      // Vence el plazo: corre el cierre programado.
      await t.queue.fireScheduled(CLOSE_CHALLENGE_JOB);
      const view = await json<CandidateChallenge>(
        await fixture.candidate.get('/v1/candidate/challenge'),
      );
      expect(view.status).toBe('SUBMITTED');
      expect(view.submittedSha).toBe(onTime);
      expect(t.github.permissionOf(name, fixture.username)).toBe('pull');
      const [state] = await sql<{ status: string; round: string; revoked: Date | null }>(
        `SELECT i.status, r.status AS round, c."writeRevokedAt" AS revoked FROM "Interview" i
           JOIN "Round" r ON r."interviewId" = i.id AND r.type = 'CHALLENGE'
           JOIN "CandidateRepo" c ON c."interviewId" = i.id WHERE i.id = $1`,
        [fixture.interviewId],
      );
      expect(state).toMatchObject({
        status: CLOSED_INTERVIEW,
        round: CLOSED_ROUND,
      });
      expect(state?.revoked).not.toBeNull();

      // Idempotente: otro cierre no cambia la entrega; otro push llega tarde.
      const { CandidateChallengeService } = await import('./candidate-challenge.service.js');
      await t.app
        .get(CandidateChallengeService)
        .close({ organizationId: orgId, candidateRepoId: fixture.repo.id });
      await postWebhook(t.baseUrl, 'push', pushPayload(name, randomSha()));
      const after = await json<CandidateChallenge>(
        await fixture.candidate.get('/v1/candidate/challenge'),
      );
      expect(after.submittedSha).toBe(onTime);
      expect(after.pushes.at(-1)?.late).toBe(true);
      expect(
        t.github.calls.filter(
          (c) => c.op === 'setCollaboratorPermission' && c.repo === fixture.repo.repoFullName,
        ),
      ).toHaveLength(1);
    });

    it('submits early: the cutoff is the submission time and later pushes are late', async () => {
      const fixture = await started();
      const name = fixture.repo.repoFullName;
      const last = randomSha();
      await postWebhook(t.baseUrl, 'push', pushPayload(name, randomSha()));
      await postWebhook(t.baseUrl, 'push', pushPayload(name, last));
      const submitted = await json<CandidateChallenge>(
        await fixture.candidate.post('/v1/candidate/challenge/submit'),
      );
      expect(submitted).toMatchObject({ status: 'SUBMITTED', submittedSha: last });
      expect(t.github.permissionOf(name, fixture.username)).toBe('pull');
      await postWebhook(t.baseUrl, 'push', pushPayload(name, randomSha()));
      const view = await json<CandidateChallenge>(
        await fixture.candidate.get('/v1/candidate/challenge'),
      );
      expect(view.submittedSha).toBe(last);
      expect(view.pushes.at(-1)?.late).toBe(true);
      // Repetir la entrega es inofensivo.
      expect(
        (
          await json<CandidateChallenge>(
            await fixture.candidate.post('/v1/candidate/challenge/submit'),
          )
        ).submittedSha,
      ).toBe(last);
    });

    it('submits with no sha when there was no on-time push', async () => {
      const fixture = await started();
      await expireDeadline(fixture.repo.id);
      await postWebhook(t.baseUrl, 'push', pushPayload(fixture.repo.repoFullName, randomSha()));
      const view = await json<CandidateChallenge>(
        await fixture.candidate.post('/v1/candidate/challenge/submit'),
      );
      expect(view).toMatchObject({ status: 'SUBMITTED', submittedSha: null });
    });

    it('submit before start is a conflict', async () => {
      const fixture = await setupChallengeCandidate(t, owner, orgId);
      expect((await fixture.candidate.post('/v1/candidate/challenge/submit')).status).toBe(409);
    });
  });

  describe('candidate isolation', () => {
    it('a candidate only ever sees its own challenge; recruiter cookies do not work here', async () => {
      const a = await started();
      const otherOrg = await registerOrg(t.baseUrl, 'Other Candidate Org');
      const b: ChallengeCandidate = await setupChallengeCandidate(
        t,
        otherOrg.client,
        otherOrg.session.organization.id,
      );
      const bView = await json<CandidateChallenge>(
        await b.candidate.get('/v1/candidate/challenge'),
      );
      expect(bView).toMatchObject({
        status: 'READY',
        githubUsername: null,
        repoUrl: null,
        pushes: [],
      });
      // Una entrega de B no toca el reto de A.
      expect((await b.candidate.post('/v1/candidate/challenge/submit')).status).toBe(409);
      const aView = await json<CandidateChallenge>(
        await a.candidate.get('/v1/candidate/challenge'),
      );
      expect(aView.status).toBe('IN_PROGRESS');
      expect((await owner.get('/v1/candidate/challenge')).status).toBe(401);
      expect((await new HttpClient(t.baseUrl).get('/v1/candidate/challenge')).status).toBe(401);
    });
  });
});
