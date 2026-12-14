import { randomUUID } from 'node:crypto';
import { AiError } from '@hiremind/ai';
import {
  codeReviewOutputSchema,
  gradeProgressSchema,
  gradeViewSchema,
  type CodeReviewOutput,
  type GradeView,
  type RunnerRequest,
  type RunnerResult,
  type StaticSignals,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CompareFile } from '../challenge/github/github.gateway.js';
import {
  postRunnerResult,
  postWebhook,
  pushPayload,
  randomSha,
  runnerResult,
  setupChallengeCandidate,
} from '../test/challenge-fixtures.js';
import { createTestApp, type HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { GRADE_SUBMISSION_JOB } from './grading.service.js';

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

const PATH = 'src/routes/tasks.ts';
const compareFile: CompareFile = {
  filename: PATH,
  previousFilename: null,
  status: 'modified',
  additions: 3,
  deletions: 1,
  patch: [
    '@@ -1,3 +1,5 @@',
    ' import { Router } from "express";',
    '-const tasks = [];',
    '+const tasks: Task[] = [];',
    '+router.post("/tasks", (req, res) => res.status(201).json(create(req.body)));',
    '+router.get("/tasks", (_req, res) => res.json(tasks));',
    ' export default router;',
  ].join('\n'),
};
const lockfile: CompareFile = { ...compareFile, filename: 'package-lock.json' };

/** Salida "de la IA": un comentario verificable y uno inventado (debe descartarse). */
function reviewOutput(): CodeReviewOutput {
  return codeReviewOutputSchema.parse({
    summary: 'Solid start; validation is missing.',
    dimensions: [
      'story_compliance',
      'architecture',
      'validation_errors',
      'security',
      'readability',
      'tests',
      'git_hygiene',
    ].map((key) => ({
      key,
      level: key === 'validation_errors' ? 2 : 3,
      rationale: 'r',
      evidence:
        key === 'tests' ? [] : [{ kind: 'code', path: PATH, line: 3, quote: 'res.status(201)' }],
    })),
    comments: [
      {
        path: PATH,
        line: 3,
        severity: 'MEDIUM',
        dimension: 'validation_errors',
        title: 'Validate the body',
        body: 'req.body goes straight into create().',
        quote: 'create(req.body)',
        suggestion: 'const input = schema.parse(req.body);',
      },
      {
        path: 'src/invented.ts',
        line: 7,
        severity: 'HIGH',
        dimension: 'security',
        title: 'SQL injection',
        body: 'Invented finding with no evidence.',
        quote: 'db.query(sql)',
      },
    ],
  });
}

function staticSignals(headSha: string): StaticSignals {
  return {
    typescript: { status: 'ok', errors: 0, diagnostics: [] },
    eslint: { status: 'ok', config: 'repo', errors: 1, warnings: 2, messages: [] },
    npmAudit: { status: 'error', critical: 0, high: 0, moderate: 0, low: 0 },
    commits: {
      status: 'ok',
      total: 1,
      items: [
        {
          sha: headSha,
          subject: 'feat: create tasks endpoint',
          bodyLength: 0,
          additions: 3,
          deletions: 1,
          filesChanged: 1,
          authoredAt: '2026-12-01T10:00:00+00:00',
          committedAt: '2026-12-01T10:00:00+00:00',
        },
      ],
    },
  };
}

describe('grading (e2e)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;
  let orgCount = 0;

  beforeAll(async () => {
    t = await createTestApp();
  });

  beforeEach(async () => {
    orgCount += 1;
    const registered = await registerOrg(t.baseUrl, `Grading Org ${String(orgCount)}`);
    owner = registered.client;
    orgId = registered.session.organization.id;
    t.ai.respond('code_review', () => reviewOutput());
  });

  afterAll(async () => {
    await t.close();
  });

  const gradeUrl = (interviewId: string, org = orgId) =>
    `/v1/orgs/${org}/interviews/${interviewId}/grade`;

  /** Candidato con el reto API iniciado, un push a tiempo y entregado. */
  async function submitted(options: { push?: boolean } = {}) {
    const fixture = await setupChallengeCandidate(t, owner, orgId);
    const username = `dev-${randomUUID().slice(0, 8)}`;
    await json(await fixture.candidate.post('/v1/candidate/challenge/github', { username }));
    await json(await fixture.candidate.post('/v1/candidate/challenge/start'));
    const [repo] = await sql<{ repoFullName: string; baseSha: string }>(
      `SELECT "repoFullName", "baseSha" FROM "CandidateRepo" WHERE "interviewId" = $1`,
      [fixture.interviewId],
    );
    if (repo === undefined) throw new Error('no repo');
    t.github.compareFiles.set(repo.repoFullName.toLowerCase(), [compareFile, lockfile]);
    const sha = randomSha();
    if (options.push !== false) {
      expect(
        (await postWebhook(t.baseUrl, 'push', pushPayload(repo.repoFullName, sha))).status,
      ).toBe(204);
    }
    await json(await fixture.candidate.post('/v1/candidate/challenge/submit'));
    await t.queue.drain();
    return { ...fixture, repo, sha };
  }

  function gradeRequests(repoFullName: string): RunnerRequest[] {
    return t.runner.requests.filter(
      (r) =>
        r.purpose === 'GRADE' &&
        r.workspace.kind === 'repo' &&
        r.workspace.fullName === repoFullName,
    );
  }

  async function deliver(request: RunnerRequest, result: Partial<RunnerResult> = {}) {
    const body: RunnerResult = { ...runnerResult(request, 'one_fails'), ...result };
    const res = await postRunnerResult(t.baseUrl, request.runId, body);
    expect(res.status).toBe(202);
    await t.queue.drain();
  }

  async function grade(interviewId: string): Promise<GradeView> {
    return gradeViewSchema.parse(await json(await owner.get(gradeUrl(interviewId))));
  }

  async function states(interviewId: string) {
    const [row] = await sql<{ interview: string; round: string; score: number | null }>(
      `SELECT i.status AS interview, r.status AS round, r.score FROM "Interview" i
         JOIN "Round" r ON r."interviewId" = i.id AND r.type = 'CHALLENGE' WHERE i.id = $1`,
      [interviewId],
    );
    return row;
  }

  it('CODE: dispatches GRADE on the last on-time SHA, scores tests per criterion, verifies the review', async () => {
    const s = await submitted();
    const [request] = gradeRequests(s.repo.repoFullName);
    if (request === undefined) throw new Error('no GRADE request');
    expect(request).toMatchObject({
      purpose: 'GRADE',
      template: 'API',
      workspace: { kind: 'repo', fullName: s.repo.repoFullName, sha: s.sha },
      baseSha: s.repo.baseSha,
    });
    expect(request.referenceAppUrl).toBeUndefined();
    expect(request.variants).toBeUndefined();
    expect(request.callbackUrl).toContain(`/internal/v1/runner/runs/${request.runId}/result`);
    // Mientras corre: RUNNING, sin puntaje; la ronda queda EVALUATING.
    const running = await grade(s.interviewId);
    expect(running).toMatchObject({ status: 'RUNNING', score: null, attempt: 1 });
    expect(await states(s.interviewId)).toMatchObject({
      interview: 'GRADING',
      round: 'EVALUATING',
    });

    await deliver(request, {
      staticSignals: staticSignals(s.sha),
      logTail:
        'npm test\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz0123 ghp_abcdefghijklmnopqrstu done',
    });
    const ready = await grade(s.interviewId);
    expect(ready.status).toBe('READY');
    expect(ready.partial).toBe(false);
    // Tests: falla exactamente uno de los tests ocultos de la muestra.
    expect(ready.tests?.outcome).toBe('completed');
    expect(ready.tests?.passed).toBe((ready.tests?.total ?? 0) - 1);
    expect(ready.tests?.missing).toEqual([]);
    expect(
      ready.tests?.stories.flatMap((st) => st.criteria.map((c) => c.criterionKey)).length,
    ).toBeGreaterThan(0);
    // npm audit con error no cuenta como limpio.
    expect(ready.static?.breakdown.map((b) => b.key)).toEqual(['typescript', 'eslint', 'git']);
    // Review: el comentario inventado se descarta y se cuenta; el lockfile queda fuera.
    expect(ready.review?.status).toBe('ok');
    expect(ready.review?.comments).toHaveLength(1);
    expect(ready.review?.comments[0]).toMatchObject({ path: PATH, line: 3, postedToPr: false });
    expect(ready.review?.dimensions.find((d) => d.key === 'tests')?.level).toBeNull();
    expect(ready.discardedEvidence).toBe(1);
    expect(ready.diff?.omitted).toEqual([{ path: 'package-lock.json', reason: 'lockfile' }]);
    expect(ready.diff?.files[0]?.hunks[0]?.lines.length).toBe(6);
    expect(ready.promptVersions).toEqual(['code-review@1']);
    expect(ready.aiCallIds).toHaveLength(1);
    expect(ready.parts.map((p) => [p.key, p.weight, p.status])).toEqual([
      ['tests', 60, 'ok'],
      ['review', 25, 'ok'],
      ['static', 15, 'ok'],
    ]);
    expect(ready.score).not.toBeNull();
    expect(await states(s.interviewId)).toEqual({
      interview: 'DEFENSE',
      round: 'EVALUATED',
      score: ready.score,
    });
    // PR apagado por defecto.
    expect(t.github.calls.some((c) => c.op === 'createReview')).toBe(false);

    // Progreso: eventos en orden y cola del log redactada.
    const progress = gradeProgressSchema.parse(
      await json(await owner.get(`${gradeUrl(s.interviewId)}/events`)),
    );
    expect(progress.events.map((e) => e.step)).toEqual(
      expect.arrayContaining([
        'queued',
        'runner_dispatched',
        'runner_completed',
        'tests_scored',
        'ai_review',
        'finalized',
      ]),
    );
    expect(progress.logTail).not.toContain('abcdefghijklmnopqrstuvwxyz0123');
    expect(progress.logTail).not.toContain('ghp_abcdefghijklmnopqrstu');
    const after = gradeProgressSchema.parse(
      await json(
        await owner.get(`${gradeUrl(s.interviewId)}/events?after=${String(progress.cursor)}`),
      ),
    );
    expect(after.events).toEqual([]);
    expect(after.cursor).toBe(progress.cursor);
    expect((await owner.get(`${gradeUrl(s.interviewId)}/events?after=abc`)).status).toBe(400);
    expect((await owner.get(`${gradeUrl(s.interviewId)}/events?foo=1`)).status).toBe(400);

    // Idempotente: tareas repetidas o viejas no cambian nada ni gastan IA.
    const calls = t.ai.calls.length;
    await t.queue.enqueue(GRADE_SUBMISSION_JOB, {
      organizationId: orgId,
      gradeId: ready.id,
      attempt: 1,
    });
    await t.queue.drain();
    expect(await grade(s.interviewId)).toEqual(ready);
    expect(t.ai.calls.length).toBe(calls);
    // Resultado repetido del runner: ya procesado.
    expect(
      (await postRunnerResult(t.baseUrl, request.runId, runnerResult(request, 'all_pass'))).status,
    ).toBe(202);
    await t.queue.drain();
    expect((await grade(s.interviewId)).score).toBe(ready.score);
    // READY completo no se reintenta.
    expect((await owner.post(`${gradeUrl(s.interviewId)}/retry`)).status).toBe(409);
  });

  it('runner infrastructure failure -> FAILED; retry runs again with a new run and ignores the old attempt', async () => {
    const s = await submitted();
    const [first] = gradeRequests(s.repo.repoFullName);
    if (first === undefined) throw new Error('no GRADE request');
    await deliver(first, { outcome: 'error', errorCode: 'internal', tests: [] });
    const failed = await grade(s.interviewId);
    expect(failed).toMatchObject({ status: 'FAILED', failureReason: 'runner_failed', score: null });
    expect(await states(s.interviewId)).toMatchObject({ interview: 'GRADING', round: 'FAILED' });

    const retried = gradeViewSchema.parse(
      await json(await owner.post(`${gradeUrl(s.interviewId)}/retry`), 202),
    );
    expect(retried.attempt).toBe(2);
    await t.queue.drain();
    const requests = gradeRequests(s.repo.repoFullName);
    expect(requests).toHaveLength(2);
    const second = requests[1];
    if (second === undefined) throw new Error('no second request');
    expect(second.runId).not.toBe(first.runId);
    // Una tarea del intento 1 no hace nada.
    await t.queue.enqueue(GRADE_SUBMISSION_JOB, {
      organizationId: orgId,
      gradeId: retried.id,
      attempt: 1,
    });
    await t.queue.drain();
    expect((await grade(s.interviewId)).status).toBe('RUNNING');
    await deliver(second, { staticSignals: staticSignals(s.sha) });
    expect(await grade(s.interviewId)).toMatchObject({ status: 'READY', attempt: 2 });
    expect(await states(s.interviewId)).toMatchObject({ interview: 'DEFENSE', round: 'EVALUATED' });
  });

  it('a runner that never answers times out into FAILED (no score from a lost run)', async () => {
    const s = await submitted();
    const view = await grade(s.interviewId);
    expect(t.queue.scheduledJobs().some((j) => j.key === `grade-${view.id}-1-timeout`)).toBe(true);
    await sql(`UPDATE "Grade" SET "runDispatchedAt" = now() - interval '2 hours' WHERE id = $1`, [
      view.id,
    ]);
    await t.queue.fireScheduled(GRADE_SUBMISSION_JOB);
    expect(await grade(s.interviewId)).toMatchObject({
      status: 'FAILED',
      failureReason: 'runner_timeout',
    });
  });

  it('AI budget exhausted: READY with partial=true from the deterministic parts; retry redoes only the AI', async () => {
    t.ai.respond('code_review', () => {
      throw new AiError('budget_exceeded', 'Monthly budget reached');
    });
    const s = await submitted();
    const [request] = gradeRequests(s.repo.repoFullName);
    if (request === undefined) throw new Error('no GRADE request');
    await deliver(request, { staticSignals: staticSignals(s.sha) });
    const partial = await grade(s.interviewId);
    expect(partial).toMatchObject({ status: 'READY', partial: true });
    expect(partial.review).toMatchObject({
      status: 'failed',
      errorCode: 'budget_exceeded',
      comments: [],
    });
    const tests = partial.parts.find((p) => p.key === 'tests');
    const stat = partial.parts.find((p) => p.key === 'static');
    expect(partial.parts.find((p) => p.key === 'review')).toMatchObject({
      status: 'failed',
      score: null,
    });
    // Pesos renormalizados sobre tests (60) y static (15).
    const expected =
      Math.round((((tests?.score ?? 0) * 60 + (stat?.score ?? 0) * 15) / 75) * 10) / 10;
    expect(partial.score).toBe(expected);
    expect(await states(s.interviewId)).toMatchObject({ interview: 'DEFENSE', round: 'EVALUATED' });

    t.ai.respond('code_review', () => reviewOutput());
    const before = t.runner.requests.length;
    await json(await owner.post(`${gradeUrl(s.interviewId)}/retry`), 202);
    await t.queue.drain();
    // READY parcial conserva la corrida: no se vuelve a pedir al runner.
    expect(t.runner.requests.length).toBe(before);
    const full = await grade(s.interviewId);
    expect(full).toMatchObject({ status: 'READY', partial: false, attempt: 2 });
    expect(full.review?.status).toBe('ok');
  });

  it('no on-time push: tests score 0 and the review is skipped without calling the runner or AI', async () => {
    const reviews = () => t.ai.calls.filter((c) => c.task === 'code_review').length;
    const calls = reviews();
    const s = await submitted({ push: false });
    expect(gradeRequests(s.repo.repoFullName)).toEqual([]);
    const view = await grade(s.interviewId);
    expect(view.status).toBe('READY');
    expect(view.tests).toMatchObject({ passed: 0, errorCode: 'no_submission' });
    expect(view.review).toMatchObject({ status: 'skipped' });
    expect(view.score).toBe(0);
    expect(reviews()).toBe(calls);
  });

  it('PR posting: off by default, on per org (OWNER only, strict body), idempotent', async () => {
    expect(await json(await owner.get(`/v1/orgs/${orgId}/settings/grading`))).toEqual({
      postReviewToPr: false,
    });
    expect(
      (
        await owner.request('PUT', `/v1/orgs/${orgId}/settings/grading`, {
          postReviewToPr: true,
          extra: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      await json(
        await owner.request('PUT', `/v1/orgs/${orgId}/settings/grading`, { postReviewToPr: true }),
      ),
    ).toEqual({ postReviewToPr: true });

    const s = await submitted();
    const [request] = gradeRequests(s.repo.repoFullName);
    if (request === undefined) throw new Error('no GRADE request');
    await deliver(request, { staticSignals: staticSignals(s.sha) });
    const view = await grade(s.interviewId);
    const repoCalls = () =>
      t.github.calls.filter((c) => 'repo' in c && c.repo === s.repo.repoFullName);
    const ops = repoCalls().map((c) => c.op);
    // Repo nuevo: la única rama creada es la de entrega (al crear el repo); la reseña va en el PR
    // PROPIO del candidato (solution -> main), sin las ramas hiremind/*.
    expect(ops.filter((op) => op === 'ensureBranch')).toHaveLength(1);
    expect(ops.filter((op) => op === 'createReview')).toHaveLength(1);
    expect(repoCalls().find((c) => c.op === 'findOrCreatePullRequest')).toMatchObject({
      head: 'solution',
      base: 'main',
    });
    const review = repoCalls().find((c) => c.op === 'createReview');
    expect(review).toMatchObject({ commitId: s.sha, comments: [{ path: PATH, line: 3 }] });
    const lower = s.repo.repoFullName.toLowerCase();
    expect(t.github.branches.get(`${lower}#solution`)).toBe(s.repo.baseSha);
    expect(t.github.branches.has(`${lower}#hiremind/submission`)).toBe(false);
    expect(view.review?.pullRequest?.number).toBeGreaterThan(0);
    expect(view.review?.comments[0]?.postedToPr).toBe(true);

    // Una tarea repetida no vuelve a publicar.
    await t.queue.enqueue(GRADE_SUBMISSION_JOB, {
      organizationId: orgId,
      gradeId: view.id,
      attempt: 1,
    });
    await t.queue.drain();
    expect(repoCalls().filter((c) => c.op === 'createReview')).toHaveLength(1);
  });

  it('anti-BOLA: another org, a candidate session and malformed ids never reach a grade', async () => {
    const s = await submitted({ push: false });
    const other = await registerOrg(t.baseUrl, 'Grading Intruder');
    const otherOrg = other.session.organization.id;
    for (const [method, suffix] of [
      ['GET', ''],
      ['POST', '/retry'],
      ['GET', '/events'],
    ] as const) {
      // Su sesión con el :orgId ajeno: 403 por OrgAccessGuard.
      expect(
        (await other.client.request(method, `${gradeUrl(s.interviewId)}${suffix}`)).status,
      ).toBe(403);
      // Su propio :orgId con la entrevista ajena: 404 (filtro por empresa + RLS).
      expect(
        (await other.client.request(method, `${gradeUrl(s.interviewId, otherOrg)}${suffix}`))
          .status,
      ).toBe(404);
      // La sesión del candidato no es una sesión de reclutador.
      expect(
        (await s.candidate.request(method, `${gradeUrl(s.interviewId)}${suffix}`)).status,
      ).toBe(401);
    }
    expect(
      (
        await other.client.request('PUT', `/v1/orgs/${orgId}/settings/grading`, {
          postReviewToPr: true,
        })
      ).status,
    ).toBe(403);
    // Un id que no es UUID no llega a la base (el pipe lo trata como inexistente).
    expect((await owner.get(gradeUrl('not-a-uuid'))).status).toBe(404);
    expect((await owner.get(gradeUrl(randomUUID()))).status).toBe(404);
    // Nada del reto expone la calificación al candidato.
    const candidateView = JSON.stringify(
      await json(await s.candidate.get('/v1/candidate/challenge')),
    );
    expect(candidateView).not.toContain('score');
    expect(candidateView).not.toContain('grade');
  });
});
