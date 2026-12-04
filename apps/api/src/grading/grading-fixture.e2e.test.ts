import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  gradeViewSchema,
  type GradeView,
  type RunnerRequest,
  type RunnerResult,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  postRunnerResult,
  postWebhook,
  pushPayload,
  randomSha,
} from '../test/challenge-fixtures.js';
import { sampleQa, setupRoleCandidate } from '../test/roles-fixtures.js';
import { createTestApp, type HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

/**
 * Modo demo local (CHALLENGE_GEN_SOURCE=fixture y GRADING_AI_SOURCE=fixture): las soluciones de
 * demo-solutions/ terminan en una calificación READY con sentido, sin ninguna llamada de IA.
 */

const DEMO = resolve(import.meta.dirname, '../../../../demo-solutions');
const GRADING_TASKS = new Set([
  'code_review',
  'grade_product',
  'grade_hr',
  'grade_case_writing',
  'match_bug_report',
]);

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

const demoJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(resolve(DEMO, path), 'utf8')) as unknown;

describe('grading in local fixture mode (demo solutions)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;
  let orgCount = 0;

  beforeAll(async () => {
    t = await createTestApp({
      env: { CHALLENGE_GEN_SOURCE: 'fixture', GRADING_AI_SOURCE: 'fixture' },
    });
  });

  beforeEach(async () => {
    orgCount += 1;
    const registered = await registerOrg(t.baseUrl, `Fixture Grading ${String(orgCount)}`);
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  async function grade(interviewId: string): Promise<GradeView> {
    return gradeViewSchema.parse(
      await json(await owner.get(`/v1/orgs/${orgId}/interviews/${interviewId}/grade`)),
    );
  }

  const gradingCalls = () => t.ai.calls.filter((c) => GRADING_TASKS.has(c.task)).length;

  function expectSensible(view: GradeView, prompt: string): void {
    expect(view.status).toBe('READY');
    expect(view.partial).toBe(false);
    expect(view.score).not.toBeNull();
    expect(view.score ?? 0).toBeGreaterThanOrEqual(40);
    expect(view.promptVersions.some((p) => p.startsWith(prompt) && p.endsWith('#fixture'))).toBe(
      true,
    );
    expect(view.aiCallIds).toEqual([]);
  }

  it('PRODUCT: the demo deliverable gets verified quotes for every criterion', async () => {
    const before = gradingCalls();
    const { candidate, interviewId } = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
    await json(await candidate.post('/v1/candidate/deliverable/start'));
    await json(
      await candidate.post(
        '/v1/candidate/deliverable/submit',
        await demoJson('product-cafe-altura/deliverable.json'),
      ),
    );
    await t.queue.drain();
    const view = await grade(interviewId);
    expectSensible(view, 'grade-product@1');
    expect(view.rubric?.criteria.every((c) => c.level !== null && c.quotes.length > 0)).toBe(true);
    expect(view.rubric?.insights.some((i) => i.covered)).toBe(true);
    expect(gradingCalls()).toBe(before);
  });

  it('HR: rubric, insights and traps from the demo deliverable', async () => {
    const { candidate, interviewId } = await setupRoleCandidate(t, owner, orgId, 'HR');
    await json(await candidate.post('/v1/candidate/deliverable/start'));
    await json(
      await candidate.post(
        '/v1/candidate/deliverable/submit',
        await demoJson('hr-telecable/deliverable.json'),
      ),
    );
    await t.queue.drain();
    const view = await grade(interviewId);
    expectSensible(view, 'grade-hr@1');
    expect(view.parts.map((p) => p.key)).toEqual(['rubric', 'insights', 'traps']);
    expect(view.rubric?.traps).not.toBeNull();
    expect(view.rubric?.flags).toEqual([]);
  });

  for (const [kind, dir, prompt] of [
    ['ACCOUNTING', 'accounting-la-ceiba', 'grade-accounting-writing@1'],
    ['AUDIT', 'audit-el-roble', 'grade-audit-writing@1'],
  ] as const) {
    it(`${kind}: the demo answers score 100 on the key; the workbook adds method evidence`, async () => {
      const { candidate, interviewId } = await setupRoleCandidate(t, owner, orgId, kind);
      await json(await candidate.post('/v1/candidate/case/start'));
      const form = new FormData();
      form.append(
        'workbook',
        new Blob([await readFile(resolve(DEMO, dir, 'working.xlsx'))]),
        'working.xlsx',
      );
      expect((await candidate.upload('/v1/candidate/case/evidence', form)).status).toBeLessThan(
        300,
      );
      await json(
        await candidate.post('/v1/candidate/case/submit', await demoJson(`${dir}/answers.json`)),
      );
      await t.queue.drain();
      const view = await grade(interviewId);
      expectSensible(view, prompt);
      expect(view.case?.key?.score).toBe(100);
      expect(view.case?.evidence?.formulaCells).toBeGreaterThan(0);
      expect(view.parts.find((p) => p.key === 'caseEvidence')?.score).toBeGreaterThan(0);
      expect(view.score ?? 0).toBeGreaterThanOrEqual(60);
    });
  }

  it('QA: the demo tests catch every seeded bug without false positives; BUGS.md rows are matched', async () => {
    const qa = await sampleQa();
    const { candidate, interviewId } = await setupRoleCandidate(t, owner, orgId, 'QA');
    await json(
      await candidate.post('/v1/candidate/challenge/github', {
        username: `qa-${randomUUID().slice(0, 8)}`,
      }),
    );
    await json(await candidate.post('/v1/candidate/challenge/start'));
    const [repo] = await sql<{ repoFullName: string; baseSha: string }>(
      `SELECT "repoFullName", "baseSha" FROM "CandidateRepo" WHERE "interviewId" = $1`,
      [interviewId],
    );
    if (repo === undefined) throw new Error('no repo');
    const testFile = await readFile(resolve(DEMO, 'qa-coupons/tests/coupons.test.ts'), 'utf8');
    const lines = testFile.split('\n');
    const sha = randomSha();
    const key = repo.repoFullName.toLowerCase();
    t.github.compareFiles.set(key, [
      {
        filename: 'tests/coupons.test.ts',
        previousFilename: null,
        status: 'added',
        additions: lines.length,
        deletions: 0,
        patch: `@@ -0,0 +1,${String(lines.length)} @@\n${lines.map((l) => `+${l}`).join('\n')}`,
      },
    ]);
    t.github.fileContents.set(
      `${key}@${sha}:BUGS.md`,
      await readFile(resolve(DEMO, 'qa-coupons/BUGS.md'), 'utf8'),
    );
    await postWebhook(t.baseUrl, 'push', pushPayload(repo.repoFullName, sha));
    await json(await candidate.post('/v1/candidate/challenge/submit'));
    await t.queue.drain();

    const request = t.runner.requests
      .filter(
        (r): r is RunnerRequest =>
          r.purpose === 'GRADE' &&
          r.workspace.kind === 'repo' &&
          r.workspace.fullName === repo.repoFullName,
      )
      .at(-1);
    if (request === undefined) throw new Error('no GRADE request');
    // La app sale de la referencia y hay una variante por falla (sin ALL_BUGS).
    expect(request.workspace).toEqual({ kind: 'repo', fullName: repo.repoFullName, sha });
    expect(request.referenceAppUrl).toBeDefined();
    expect(request.variants?.map((v) => v.key)).toEqual(qa.bugs.map((b) => b.key));

    const titles = [...testFile.matchAll(/^\s*it\('([^']+)'/gm)].map((m) => m[1] ?? '');
    const name = (title: string) => `tests/coupons.test.ts > ${title}`;
    const tests = (failing: string | null) =>
      titles.map((title) => ({
        storyKey: null,
        criterionKey: null,
        name: name(title),
        status: title === failing ? ('failed' as const) : ('passed' as const),
        durationMs: 5,
      }));
    const result: RunnerResult = {
      runId: request.runId,
      outcome: 'completed',
      tests: tests(null),
      durationMs: 20_000,
      logTail: 'ok',
      variants: qa.bugs.map((bug) => ({
        key: bug.key,
        outcome: 'completed' as const,
        tests: tests(
          titles.find((x) => x.startsWith(`[${bug.storyKey}][${bug.criterionKey}]`)) ?? null,
        ),
      })),
    };
    expect((await postRunnerResult(t.baseUrl, request.runId, result)).status).toBe(202);
    await t.queue.drain();

    const view = await grade(interviewId);
    expectSensible(view, 'code-review@1');
    expect(view.qa?.falsePositives).toEqual([]);
    expect(view.qa?.bugs.every((b) => b.caught)).toBe(true);
    expect(view.parts.find((p) => p.key === 'qaBugs')?.score).toBe(100);
    expect(view.qa?.report.found).toBe(true);
    expect(view.qa?.report.rows).toBe(5);
    expect(view.review?.status).toBe('ok');
    expect(view.review?.comments.length).toBeGreaterThan(0);
  });
});
