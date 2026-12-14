import { randomUUID } from 'node:crypto';
import type { CandidateChallenge } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  postWebhook,
  pushPayload,
  randomSha,
  setupChallengeCandidate,
} from '../test/challenge-fixtures.js';
import { createTestApp, registerOrg, type HttpClient, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { CLOSE_CHALLENGE_JOB } from './candidate-challenge.service.js';
import { GitHubError } from './github/github.gateway.js';

/**
 * Entrega por rama: en los repos nuevos solo cuenta `solution` (main queda intacta). El plazo es el
 * núcleo anti-trampa: estas pruebas van primero. GitHub y la IA son dobles (nunca reales).
 */

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

async function json<T>(res: Response, status = 200): Promise<T> {
  const body: unknown = await res.json();
  if (res.status !== status) throw new Error(`expected ${String(status)}: ${JSON.stringify(body)}`);
  return body as T;
}

const MAIN = 'refs/heads/main';
const SOLUTION = 'refs/heads/solution';

describe('candidate delivery on a branch (e2e)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const registered = await registerOrg(t.baseUrl, 'Branch Delivery Org');
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  async function started() {
    const fixture = await setupChallengeCandidate(t, owner, orgId);
    const username = `dev-${randomUUID().slice(0, 8)}`;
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

  const expire = (repoId: string) =>
    sql(
      `UPDATE "CandidateRepo" SET "startedAt" = now() - interval '2 hours',
         "deadlineAt" = now() - interval '1 second' WHERE id = $1`,
      [repoId],
    );

  const pushes = (repoId: string) =>
    sql<{ sha: string; late: boolean; ref: string }>(
      `SELECT sha, late, ref FROM "PushEvent" WHERE "candidateRepoId" = $1 ORDER BY "receivedAt"`,
      [repoId],
    );

  async function close(candidate: HttpClient) {
    await t.queue.fireScheduled(CLOSE_CHALLENGE_JOB);
    return json<CandidateChallenge>(await candidate.get('/v1/candidate/challenge'));
  }

  describe('deadline (anti-cheat core)', () => {
    it('a push on the branch before the deadline is graded; a later one is late', async () => {
      const f = await started();
      const name = f.repo.repoFullName;
      const onTime = randomSha();
      await postWebhook(t.baseUrl, 'push', pushPayload(name, onTime));
      await expire(f.repo.id);
      const late = randomSha();
      await postWebhook(t.baseUrl, 'push', pushPayload(name, late));
      expect(await pushes(f.repo.id)).toEqual([
        { sha: onTime, late: false, ref: SOLUTION },
        { sha: late, late: true, ref: SOLUTION },
      ]);
      const view = await close(f.candidate);
      expect(view.status).toBe('SUBMITTED');
      expect(view.submittedSha).toBe(onTime);
    });

    it('a push only to main is no submission, even on time', async () => {
      const f = await started();
      const name = f.repo.repoFullName;
      const res = await postWebhook(
        t.baseUrl,
        'push',
        pushPayload(name, randomSha(), { ref: MAIN }),
      );
      expect(res.status).toBe(204);
      expect(await pushes(f.repo.id)).toEqual([]);
      await expire(f.repo.id);
      const view = await close(f.candidate);
      expect(view.status).toBe('SUBMITTED');
      expect(view.submittedSha).toBeNull();
    });

    it('the branch head equal to the base commit (the branch just created) is no submission', async () => {
      const f = await started();
      await postWebhook(t.baseUrl, 'push', pushPayload(f.repo.repoFullName, f.repo.baseSha));
      await expire(f.repo.id);
      expect((await close(f.candidate)).submittedSha).toBeNull();
    });

    it('main pushes cannot replace a valid branch submission', async () => {
      const f = await started();
      const name = f.repo.repoFullName;
      const good = randomSha();
      await postWebhook(t.baseUrl, 'push', pushPayload(name, good));
      await postWebhook(t.baseUrl, 'push', pushPayload(name, randomSha(), { ref: MAIN }));
      await expire(f.repo.id);
      expect((await close(f.candidate)).submittedSha).toBe(good);
    });

    it('old repos (no marker) keep counting the default branch only', async () => {
      const f = await started();
      const name = f.repo.repoFullName;
      await sql(`UPDATE "CandidateRepo" SET "deliveryBranch" = NULL WHERE id = $1`, [f.repo.id]);
      const onMain = randomSha();
      await postWebhook(t.baseUrl, 'push', pushPayload(name, onMain, { ref: MAIN }));
      await postWebhook(t.baseUrl, 'push', pushPayload(name, randomSha(), { ref: SOLUTION }));
      expect(await pushes(f.repo.id)).toEqual([{ sha: onMain, late: false, ref: MAIN }]);
      await expire(f.repo.id);
      expect((await close(f.candidate)).submittedSha).toBe(onMain);
    });
  });

  describe('repo creation', () => {
    it('marks the repo, creates the branch at the initial commit, tells the candidate and protects main', async () => {
      const f = await started();
      expect(f.view.deliveryBranch).toBe('solution');
      const name = f.repo.repoFullName;
      const lower = name.toLowerCase();
      expect(t.github.branches.get(`${lower}#solution`)).toBe(f.repo.baseSha);
      const calls = t.github.calls.filter((c) => 'repo' in c && c.repo === name);
      expect(calls.find((c) => c.op === 'ensureBranch')).toMatchObject({
        branch: 'solution',
        sha: f.repo.baseSha,
      });
      expect(calls.find((c) => c.op === 'protectBranch')).toMatchObject({ branch: 'main' });
      expect(t.github.protectedBranches.has(`${lower}#main`)).toBe(true);
      const [row] = await sql<{ deliveryBranch: string | null }>(
        `SELECT "deliveryBranch" FROM "CandidateRepo" WHERE id = $1`,
        [f.repo.id],
      );
      expect(row?.deliveryBranch).toBe('solution');
    });

    it('a refused protection (403/404/422) or branch creation never breaks repo creation', async () => {
      for (const status of ['status_403', 'status_404', 'status_422']) {
        t.github.failNext.set('protectBranch', new GitHubError(status, false));
        const f = await started();
        expect(f.view.status).toBe('IN_PROGRESS');
        expect(f.view.deliveryBranch).toBe('solution');
        expect(t.github.protectedBranches.has(`${f.repo.repoFullName.toLowerCase()}#main`)).toBe(
          false,
        );
      }
      // Sin la rama creada: el reto arranca igual y el nombre sigue siendo el de la entrega.
      t.github.failNext.set('ensureBranch', new GitHubError('status_500', true));
      const f = await started();
      expect(f.view.status).toBe('IN_PROGRESS');
      expect(f.view.deliveryBranch).toBe('solution');
      expect(t.github.branches.has(`${f.repo.repoFullName.toLowerCase()}#solution`)).toBe(false);
      // Una rama creada por el candidato con ese nombre cuenta igual.
      const sha = randomSha();
      await postWebhook(t.baseUrl, 'push', pushPayload(f.repo.repoFullName, sha));
      expect((await pushes(f.repo.id)).map((p) => p.sha)).toEqual([sha]);
    });
  });
});
