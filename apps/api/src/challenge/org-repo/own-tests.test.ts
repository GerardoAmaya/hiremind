import { describe, expect, it } from 'vitest';
import type { RunnerResult, UserStory } from '@hiremind/shared';
import { scoreHiddenTests } from '../../grading/scoring.js';
import { hiddenTestFileCount, stripHiddenTests } from './hidden-tests.js';
import { evaluateOwnTestsRun, isOwnTestsSource } from './own-tests.js';

const story = (key: string, criteria: number): UserStory => ({
  key,
  title: `Story ${key}`,
  narrative: 'As a clerk I want something useful.',
  difficulty: 'MEDIUM',
  criteria: Array.from({ length: criteria }, (_, i) => ({
    key: `AC-${String(i + 1)}`,
    given: 'g',
    when: 'w',
    then: 't',
  })),
});
const STORIES = [story('HU-1', 2), story('HU-2', 1)];

function result(
  tests: [string, RunnerResult['tests'][number]['status']][],
  over: Partial<RunnerResult> = {},
): RunnerResult {
  return {
    runId: '0b9f0a52-3a0e-4d8e-9a43-6a2b1f3c9d10',
    outcome: 'completed',
    tests: tests.map(([name, status]) => {
      const tag = /HU-(\d) AC-(\d)/.exec(name);
      return {
        storyKey: tag ? `HU-${tag[1] ?? ''}` : null,
        criterionKey: tag ? `AC-${tag[2] ?? ''}` : null,
        name,
        status,
        durationMs: 1,
      };
    }),
    durationMs: 10,
    logTail: '',
    ...over,
  };
}

describe('stripHiddenTests (candidate snapshot)', () => {
  const entries = [
    { path: 'src/app.js' },
    { path: 'hiremind-tests/a.test.mjs' },
    { path: 'hiremind-tests/deep/fixture.json' },
    { path: 'HIREMIND-TESTS/upper.md' },
    { path: 'hiremind-tests-public/readme.md' },
    { path: 'docs/hiremind-tests/x.md' },
  ];

  it('removes the hidden dir (any case) and keeps everything else', () => {
    expect(
      stripHiddenTests(entries, { hidden_tests: 'hiremind-tests' }).map((e) => e.path),
    ).toEqual(['src/app.js', 'hiremind-tests-public/readme.md', 'docs/hiremind-tests/x.md']);
    expect(stripHiddenTests(entries, {})).toHaveLength(entries.length);
  });

  it('counts the files the runner will mount (exact path)', () => {
    expect(hiddenTestFileCount(entries, { hidden_tests: 'hiremind-tests' })).toBe(2);
    expect(hiddenTestFileCount(entries, {})).toBe(0);
  });
});

describe('isOwnTestsSource', () => {
  const config = {
    version: 1,
    runtime: 'node22',
    install: 'npm ci',
    start: 'npm start',
    port: 3000,
    health: '/health',
  };
  const source = (extra: object) => ({
    kind: 'org_repo',
    connectionId: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
    repoFullName: 'acme/api',
    repoId: 42,
    commitSha: 'a'.repeat(40),
    runtime: 'node22',
    config: { ...config, ...extra },
  });

  it('is true only for org repos with hidden_tests', () => {
    expect(
      isOwnTestsSource(source({ stories: 'docs/s.md', hidden_tests: 'qa', test: 'npm test' })),
    ).toBe(true);
    expect(isOwnTestsSource(source({ stories: 'docs/s.md' }))).toBe(false);
    expect(isOwnTestsSource({ kind: 'builtin' })).toBe(false);
    expect(isOwnTestsSource(null)).toBe(false);
  });
});

describe('evaluateOwnTestsRun', () => {
  it('ok when every criterion has a tagged test; pass/fail does not matter', () => {
    const evaluation = evaluateOwnTestsRun(
      result([
        ['HU-1 AC-1 a', 'failed'],
        ['HU-1 AC-2 b', 'passed'],
        ['HU-2 AC-1 c', 'skipped'],
        ['helper', 'passed'],
      ]),
      STORIES,
    );
    expect(evaluation.ok).toBe(true);
    expect(evaluation.issues).toEqual([]);
    expect(evaluation.names).toEqual([
      { storyKey: 'HU-1', criterionKey: 'AC-1', name: 'HU-1 AC-1 a' },
      { storyKey: 'HU-1', criterionKey: 'AC-2', name: 'HU-1 AC-2 b' },
      { storyKey: 'HU-2', criterionKey: 'AC-1', name: 'HU-2 AC-1 c' },
    ]);
  });

  it('reports untagged reports, unknown stories/criteria, duplicates and gaps per story', () => {
    expect(evaluateOwnTestsRun(result([['plain', 'passed']]), STORIES).issues).toEqual([
      {
        storyKey: null,
        message:
          'The report has 1 test(s) but none is tagged: put "HU-n AC-m" in each test name (for example "HU-1 AC-2 returns 404").',
      },
    ]);
    const evaluation = evaluateOwnTestsRun(
      result([
        ['HU-1 AC-1 a', 'passed'],
        ['HU-1 AC-1 a', 'passed'],
        ['HU-3 AC-1 x', 'passed'],
        ['HU-2 AC-4 y', 'passed'],
      ]),
      STORIES,
    );
    expect(evaluation.ok).toBe(false);
    expect(evaluation.names).toEqual([]);
    expect(evaluation.issues).toEqual([
      { storyKey: 'HU-1', message: 'Two tests have the same name: "HU-1 AC-1 a".' },
      { storyKey: null, message: '"HU-3 AC-1 x" is tagged HU-3, which is not one of the stories.' },
      { storyKey: 'HU-2', message: '"HU-2 AC-4 y" is tagged AC-4, which HU-2 does not have.' },
      { storyKey: 'HU-1', message: 'No test is tagged "HU-1 AC-2".' },
      { storyKey: 'HU-2', message: 'No test is tagged "HU-2 AC-1".' },
    ]);
  });

  it('maps runner errors to an actionable hint', () => {
    const evaluation = evaluateOwnTestsRun(
      result([], { outcome: 'error', errorCode: 'install_failed' }),
      STORIES,
    );
    expect(evaluation.ok).toBe(false);
    expect(evaluation.issues[0]?.message).toContain('install');
  });
});

describe('grading with company tests', () => {
  it('maps per-story pass/fail into the report structure; missing tests count as failed', () => {
    const expected = evaluateOwnTestsRun(
      result([
        ['HU-1 AC-1 a', 'failed'],
        ['HU-1 AC-2 b', 'failed'],
        ['HU-2 AC-1 c', 'failed'],
      ]),
      STORIES,
    ).names;
    // El candidato borró el test de HU-2 (no corre) y resolvió HU-1 a medias.
    const graded = result([
      ['HU-1 AC-1 a', 'passed'],
      ['HU-1 AC-2 b', 'failed'],
      ['helper', 'passed'],
    ]);
    const { part, score } = scoreHiddenTests(STORIES, expected, graded, {
      runId: graded.runId,
      outcome: 'completed',
      errorCode: null,
      durationMs: 10,
    });
    expect(score).toBe(33.3);
    expect(part.missing).toEqual(['HU-2 AC-1 c']);
    expect(part.stories.map((s) => [s.storyKey, s.status, s.passed, s.total])).toEqual([
      ['HU-1', 'partial', 1, 2],
      ['HU-2', 'failed', 0, 1],
    ]);
    expect(part.stories[1]?.criteria[0]?.tests[0]).toEqual({
      name: 'HU-2 AC-1 c',
      status: 'failed',
      message: 'did not run',
    });
  });
});
