import { describe, expect, it, vi } from 'vitest';
import { challengeDetail, JOB, ORG, stories } from '../../test/challenge-fixtures';
import { challengeErrorKind, createChallengeApi } from '../api/challenge';
import { createApiClient } from '../api/client';
import { ApiError } from '../api/errors';
import {
<<<<<<< HEAD
  readableRunnerLog,
=======
  estimatedProgress,
  formatElapsed,
  hasValidationPhase,
>>>>>>> origin/main
  challengeStepOf,
  displayTestName,
  generationSteps,
  visibleValidationStep,
  groupHiddenTests,
  safeGithubRepoUrl,
  secondsUntil,
  shortSha,
  sortPushes,
  tailLines,
} from './challenge';

function json(status: number, body: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

describe('challenge API client', () => {
  it('builds encoded recruiter paths and validates with the shared schema', async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
      json(200, challengeDetail()),
    );
    const api = createChallengeApi(createApiClient({ fetch }));
    await api.detail('org/1', JOB);
    await api.publish(ORG, JOB);
    expect(fetch.mock.calls[0]?.[0]).toBe(`/api/v1/orgs/org%2F1/jobs/${JOB}/challenge`);
    expect(fetch.mock.calls[1]?.[0]).toBe(`/api/v1/orgs/${ORG}/jobs/${JOB}/challenge/publish`);
    expect(fetch.mock.calls[1]?.[1].method).toBe('POST');
  });

  it('rejects a detail that breaks the contract', async () => {
    const api = createChallengeApi(createApiClient({ fetch: () => json(200, { id: 'x' }) }));
    await expect(api.detail(ORG, JOB)).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('sends the GitHub username as the strict body and never refreshes on 401', async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
      json(401, { error: 'unauthorized', message: 'no' }),
    );
    const api = createChallengeApi(createApiClient({ fetch }));
    await expect(api.registerGithub('octocat')).rejects.toMatchObject({ code: 'unauthorized' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/candidate/challenge/github');
    expect(fetch.mock.calls[0]?.[1].body).toBe(JSON.stringify({ username: 'octocat' }));
  });

  it.each([
    [new ApiError('bad_request', 422, ''), 'github_not_found'],
    [new ApiError('conflict', 409, ''), 'conflict'],
    [new ApiError('quota_exceeded', 429, ''), 'quota'],
    [new ApiError('rate_limited', 429, ''), 'rate_limited'],
    [new ApiError('not_found', 404, ''), 'not_found'],
    [new ApiError('unauthorized', 401, ''), 'session'],
    [new ApiError('forbidden', 403, ''), 'forbidden'],
    [new ApiError('network', 0, ''), 'network'],
    [new Error('x'), 'generic'],
  ])('maps error %# to %s', (error, kind) => {
    expect(challengeErrorKind(error)).toBe(kind);
  });

  it('recognizes the 422 validation_failed body from a real response', async () => {
    const api = createChallengeApi(
      createApiClient({ fetch: () => json(422, { error: 'validation_failed', message: 'no' }) }),
    );
    await api.registerGithub('ghost-user').catch((e: unknown) => {
      expect(challengeErrorKind(e)).toBe('github_not_found');
    });
    expect.assertions(1);
  });
});

describe('generation steps', () => {
  it('follows the pipeline from generation to both validation runs', () => {
    expect(generationSteps(challengeDetail({ status: 'GENERATING', validation: [] }))).toEqual([
      'running',
      'pending',
      'pending',
    ]);
    expect(generationSteps(challengeDetail({ status: 'VALIDATING', validation: [] }))).toEqual([
      'ok',
      'running',
      'pending',
    ]);
    const [reference] = challengeDetail().validation;
    expect(
      generationSteps(
        challengeDetail({ status: 'VALIDATING', validation: reference ? [reference] : [] }),
      ),
    ).toEqual(['ok', 'ok', 'running']);
    expect(generationSteps(challengeDetail())).toEqual(['ok', 'ok', 'ok']);
  });

  it('marks the failing step', () => {
    expect(generationSteps(challengeDetail({ status: 'FAILED', validation: [] }))).toEqual([
      'fail',
      'pending',
      'pending',
    ]);
    const detail = challengeDetail({ status: 'FAILED' });
    const broken = detail.validation.map((run) =>
      run.purpose === 'VALIDATE_TEMPLATE' ? { ...run, ok: false } : run,
    );
    expect(generationSteps({ ...detail, validation: broken })).toEqual(['ok', 'ok', 'fail']);
    // La línea visible de validación junta las dos corridas: falla si la oculta falla.
    expect(visibleValidationStep({ ...detail, validation: broken })).toBe('fail');
    expect(visibleValidationStep(challengeDetail())).toBe('ok');
    expect(visibleValidationStep(challengeDetail({ status: 'GENERATING', validation: [] }))).toBe(
      'pending',
    );
    expect(visibleValidationStep(challengeDetail({ status: 'VALIDATING', validation: [] }))).toBe(
      'running',
    );
  });
});

describe('challenge helpers', () => {
  it('groups hidden test names by story and criterion in numeric order', () => {
    const groups = groupHiddenTests(
      [
        { storyKey: 'HU-1', criterionKey: 'AC-10', name: 'z' },
        { storyKey: 'HU-2', criterionKey: 'AC-1', name: 'b' },
        { storyKey: 'HU-1', criterionKey: 'AC-2', name: 'a' },
      ],
      stories,
    );
    expect(groups.map((g) => g.storyKey)).toEqual(['HU-1', 'HU-2']);
    expect(groups[0]?.title).toBe('Story number 1');
    expect(groups[0]?.criteria.map((c) => c.criterionKey)).toEqual(['AC-2', 'AC-10']);
  });

  it('strips the routing prefix from test names', () => {
    expect(displayTestName('[HU-1][AC-2] creates a product')).toBe('creates a product');
    expect(displayTestName('plain name')).toBe('plain name');
  });

  it('keeps only the last non-empty log lines', () => {
    expect(tailLines('a\n\nb\nc\n', 2)).toBe('b\nc');
  });

  it('counts seconds to the deadline without going negative', () => {
    const now = Date.parse('2026-12-03T10:00:00.000Z');
    expect(secondsUntil('2026-12-03T10:01:00.000Z', now)).toBe(60);
    expect(secondsUntil('2026-12-03T10:00:00.500Z', now)).toBe(1);
    expect(secondsUntil('2026-12-03T09:00:00.000Z', now)).toBe(0);
    expect(secondsUntil(null, now)).toBeNull();
  });

  it('only links https github.com repositories', () => {
    expect(safeGithubRepoUrl('https://github.com/hm-challenges/ada-123')).toBe(
      'https://github.com/hm-challenges/ada-123',
    );
    expect(safeGithubRepoUrl('javascript:alert(1)')).toBeNull();
    expect(safeGithubRepoUrl('http://github.com/a/b')).toBeNull();
    expect(safeGithubRepoUrl('https://evil.example/a/b')).toBeNull();
    expect(safeGithubRepoUrl('https://github.com/a/b/c')).toBeNull();
    expect(safeGithubRepoUrl(null)).toBeNull();
  });

  it('sorts pushes newest first and shortens SHAs', () => {
    const sorted = sortPushes([
      { sha: 'a', receivedAt: '2026-12-03T10:00:00.000Z', late: false, commitCount: 1 },
      { sha: 'b', receivedAt: '2026-12-03T10:05:00.000Z', late: false, commitCount: 1 },
    ]);
    expect(sorted.map((p) => p.sha)).toEqual(['b', 'a']);
    expect(shortSha('0123456789abcdef')).toBe('0123456');
  });

  it('maps the interview status to the challenge step on the candidate home', () => {
    expect(challengeStepOf('BEHAVIORAL')).toBe('locked');
    expect(challengeStepOf('CHALLENGE')).toBe('open');
    expect(challengeStepOf('GRADING')).toBe('done');
    expect(challengeStepOf('CANCELLED')).toBe('locked');
  });

  it('opens the challenge step once the challenge is ready to start', () => {
    // Conductual terminada y reto publicado: el inicio debe dar el botón para empezarlo.
    expect(challengeStepOf('BEHAVIORAL', 'READY')).toBe('open');
    expect(challengeStepOf('BEHAVIORAL', 'LOCKED')).toBe('locked');
    expect(challengeStepOf('BEHAVIORAL', null)).toBe('locked');
    expect(challengeStepOf('CANCELLED', 'READY')).toBe('locked');
  });
});

<<<<<<< HEAD
describe('readableRunnerLog', () => {
  it('joins each request with its response and keeps non-JSON lines', () => {
    const log = [
      '{"level":30,"reqId":"req-1","req":{"method":"POST","url":"/api/leads"},"msg":"incoming request"}',
      '{"level":30,"reqId":"req-1","res":{"statusCode":201},"responseTime":0.5875,"msg":"request completed"}',
      '{"level":30,"reqId":"req-2","req":{"method":"GET","url":"/api/nope"},"msg":"incoming request"}',
      '{"level":30,"reqId":"req-2","res":{"statusCode":404},"responseTime":12.4,"msg":"request completed"}',
      '{"level":30,"reqId":"req-3","req":{"method":"GET","url":"/api/stats"},"msg":"incoming request"}',
      '{"level":30,"reqId":"req-3","res":{"statusCode":500},"responseTime":3,"msg":"request completed"}',
      '{"level":50,"msg":"boom"}',
      'Tests  11 passed',
      '{"level":30,"reqId":"req-4","req":{"method":"GET","url":"/health"},"msg":"incoming request"}',
      '{not json',
    ].join('\n');
    expect(readableRunnerLog(log)).toEqual([
      { kind: 'ok', text: 'POST /api/leads', meta: '201 · 0.6 ms' },
      { kind: 'info', text: 'GET /api/nope', meta: '404 · 12 ms' },
      { kind: 'fail', text: 'GET /api/stats', meta: '500 · 3.0 ms' },
      { kind: 'fail', text: 'boom' },
      { kind: 'output', text: 'Tests  11 passed' },
      { kind: 'output', text: '{not json' },
      { kind: 'info', text: 'GET /health' },
    ]);
  });

  it('keeps only the last lines', () => {
    const many = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`).join('\n');
    expect(readableRunnerLog(many, 5).map((l) => l.text)).toEqual([
      'line 55',
      'line 56',
      'line 57',
      'line 58',
      'line 59',
    ]);
=======
describe('estimated generation progress', () => {
  it('stays in the first half while generating and in the second while validating', () => {
    const gen = (elapsedSeconds: number) =>
      estimatedProgress({ template: 'FULLSTACK', validating: false, elapsedSeconds });
    const val = (elapsedSeconds: number) =>
      estimatedProgress({ template: 'FULLSTACK', validating: true, elapsedSeconds });
    expect(gen(0)).toBe(0);
    expect(gen(3600)).toBe(45);
    expect(val(0)).toBe(45);
    expect(val(60)).toBeGreaterThan(45);
    expect(val(36000)).toBe(95);
    expect(gen(60)).toBeLessThan(gen(120));
  });

  it('uses a single phase for templates without a runner validation', () => {
    expect(hasValidationPhase('PRODUCT')).toBe(false);
    expect(
      estimatedProgress({ template: 'PRODUCT', validating: false, elapsedSeconds: 36000 }),
    ).toBe(95);
  });

  it('formats elapsed time as m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(134)).toBe('2:14');
>>>>>>> origin/main
  });
});
