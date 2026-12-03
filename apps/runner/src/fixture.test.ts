import { fileURLToPath } from 'node:url';
import { HIDDEN_TEST_NAME_PATTERN } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import {
  loadSampleChallenge,
  loadSampleFullstackChallenge,
  loadSampleQaChallenge,
  qaVariants,
} from './fixture.js';
import { mapTestName } from './report.js';
import { parseRequest } from './request.js';

const RUNNER_HOME = fileURLToPath(new URL('..', import.meta.url));

describe('sample-api fixture', () => {
  it('has the shape the AI generates (generatedChallengeSchema)', async () => {
    const challenge = await loadSampleChallenge(RUNNER_HOME);
    expect(challenge.stories.map((s) => s.key)).toEqual(['HU-1', 'HU-2', 'HU-3']);
    expect(challenge.referenceSolution.every((f) => f.path.startsWith('src/'))).toBe(true);
  });

  it('names every hidden test [HU-n][AC-m] and covers each criterion with at least 2 per HU', async () => {
    const challenge = await loadSampleChallenge(RUNNER_HOME);
    const names = challenge.hiddenTests.flatMap((f) =>
      [...f.content.matchAll(/\bit\(\s*'([^']+)'/g)].map((m) => m[1] ?? ''),
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(HIDDEN_TEST_NAME_PATTERN);
    for (const story of challenge.stories) {
      const tested = new Set(
        names.filter((n) => n.startsWith(`[${story.key}]`)).map((n) => mapTestName(n).criterionKey),
      );
      expect(tested.size, story.key).toBeGreaterThanOrEqual(2);
      for (const c of story.criteria) expect(tested.has(c.key), `${story.key} ${c.key}`).toBe(true);
    }
  });
});

describe('sample-fullstack fixture', () => {
  it('has the shape the AI generates, with Playwright .spec.ts hidden tests', async () => {
    const challenge = await loadSampleFullstackChallenge(RUNNER_HOME);
    expect(challenge.stories.map((s) => s.key)).toEqual(['HU-1', 'HU-2', 'HU-3']);
    expect(challenge.hiddenTests.length).toBeGreaterThan(0);
    expect(challenge.hiddenTests.every((f) => f.path.endsWith('.spec.ts'))).toBe(true);
    expect(challenge.referenceSolution.every((f) => f.path.startsWith('src/'))).toBe(true);
  });

  it('follows the hidden-test rules: top-level [HU-n][AC-m] tests, no check(), every criterion covered', async () => {
    const challenge = await loadSampleFullstackChallenge(RUNNER_HOME);
    const sources = challenge.hiddenTests.map((f) => f.content);
    for (const src of sources) {
      expect(src).toMatch(/from '@playwright\/test'/);
      expect(src).not.toMatch(/test\.describe\(/);
      expect(src).not.toMatch(/\.check\(\)/);
      expect(src).not.toMatch(/https?:\/\//);
    }
    const names = sources.flatMap((src) =>
      [...src.matchAll(/^test\(\s*'([^']+)'/gm)].map((m) => m[1] ?? ''),
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(HIDDEN_TEST_NAME_PATTERN);
    for (const story of challenge.stories) {
      const tested = new Set(
        names.filter((n) => n.startsWith(`[${story.key}]`)).map((n) => mapTestName(n).criterionKey),
      );
      for (const c of story.criteria) expect(tested.has(c.key), `${story.key} ${c.key}`).toBe(true);
    }
  });
});

describe('sample-qa fixture', () => {
  it('has the shape the AI generates (generatedQaChallengeSchema) with exact, non-overlapping bugs', async () => {
    // loadSampleQaChallenge ya comprueba que cada find aparece una vez y que no se solapan.
    const challenge = await loadSampleQaChallenge(RUNNER_HOME);
    expect(challenge.stories.map((s) => s.key)).toEqual(['HU-1', 'HU-2', 'HU-3']);
    expect(challenge.referenceApp.every((f) => f.path.startsWith('src/'))).toBe(true);
    expect(challenge.referenceTests.every((f) => f.path.endsWith('.test.ts'))).toBe(true);
    expect(challenge.bugs.map((b) => b.key)).toEqual(['BUG-1', 'BUG-2', 'BUG-3', 'BUG-4', 'BUG-5']);
    // Cada falla apunta a un criterio que existe.
    for (const bug of challenge.bugs) {
      const story = challenge.stories.find((s) => s.key === bug.storyKey);
      expect(
        story?.criteria.some((c) => c.key === bug.criterionKey),
        bug.key,
      ).toBe(true);
    }
  });

  it('names every reference test [HU-n][AC-m] and covers every criterion', async () => {
    const challenge = await loadSampleQaChallenge(RUNNER_HOME);
    const names = challenge.referenceTests.flatMap((f) =>
      [...f.content.matchAll(/\bit\(\s*'([^']+)'/g)].map((m) => m[1] ?? ''),
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(HIDDEN_TEST_NAME_PATTERN);
    for (const story of challenge.stories) {
      const covered = new Set(
        names.filter((n) => n.startsWith(`[${story.key}]`)).map((n) => mapTestName(n).criterionKey),
      );
      for (const c of story.criteria) {
        expect(covered.has(c.key), `${story.key} ${c.key}`).toBe(true);
      }
    }
    for (const src of challenge.referenceTests.map((f) => f.content)) {
      expect(src).toMatch(/process\.env\.CHALLENGE_BASE_URL/);
      expect(src).not.toMatch(/https?:\/\//);
    }
  });

  it('builds a VALIDATE_QA request (each bug + ALL_BUGS) that fits the runner request limit', async () => {
    const challenge = await loadSampleQaChallenge(RUNNER_HOME);
    const variants = qaVariants(challenge);
    expect(variants.map((v) => v.key)).toEqual([
      'BUG-1',
      'BUG-2',
      'BUG-3',
      'BUG-4',
      'BUG-5',
      'ALL_BUGS',
    ]);
    const raw = JSON.stringify({
      runId: '0b9f0a52-3a0e-4d8e-9a43-6a2b1f3c9d10',
      challengeId: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
      purpose: 'VALIDATE_QA',
      template: 'QA',
      workspace: { kind: 'bundle', url: 'https://r2.example.com/b.gz?X-Amz-Signature=1' },
      hiddenTestsUrl: 'https://r2.example.com/t.bin?X-Amz-Signature=2',
      callbackUrl: 'https://api.example.com/internal/v1/runner/runs/x/result',
      variants,
    });
    expect(parseRequest(raw).variants).toEqual(variants);
  });
});
