import { fileURLToPath } from 'node:url';
import { HIDDEN_TEST_NAME_PATTERN } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { loadSampleChallenge, loadSampleFullstackChallenge } from './fixture.js';
import { mapTestName } from './report.js';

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
