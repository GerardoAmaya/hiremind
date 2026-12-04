import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ownChallengeLevel } from '@hiremind/shared';
import { parseHiremindConfig } from './hiremind-yml.js';
import { loadSampleOrgRepoChallenge } from './org-repo-snapshot.service.js';
import {
  decodeFailureDetail,
  encodeFailureDetail,
  resolveOwnStories,
  storiesFailureDetail,
  storiesFileFromSnapshot,
} from './own-stories.js';
import { ownStoryTestsErrors } from './reference-files.js';

const EXAMPLES = new URL('../../../../../examples/own-challenge/', import.meta.url);
const example = (name: string) => readFileSync(new URL(name, EXAMPLES), 'utf8');

describe('own challenge examples (copied verbatim by the integrations page)', () => {
  it('parses the level 1 examples with the real YAML parser', () => {
    for (const file of ['hiremind.yml', 'hiremind.inline.yml']) {
      const parsed = parseHiremindConfig(example(file));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(ownChallengeLevel(parsed.config)).toBe('own_stories');
    }
  });

  it('parses the level 2 example (hidden_tests + test) with the real YAML parser', () => {
    const parsed = parseHiremindConfig(example('hiremind.tests.yml'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(ownChallengeLevel(parsed.config)).toBe('own_tests');
    expect(parsed.config.hidden_tests).toBe('hiremind-tests');
    expect(parsed.config.test).toContain('$HIREMIND_REPORT_DIR');
    expect(example('hiremind-tests/books.test.mjs')).toMatch(/HU-1 AC-1/);
  });

  it('resolves inline stories and the markdown file to the same story shape', () => {
    const inline = parseHiremindConfig(example('hiremind.inline.yml'));
    if (!inline.ok) throw new Error('invalid example');
    const fromInline = resolveOwnStories(inline.config, null);
    expect(fromInline).toMatchObject({ ok: true, stories: [{ key: 'HU-1', difficulty: 'EASY' }] });

    const file = parseHiremindConfig(example('hiremind.yml'));
    if (!file.ok) throw new Error('invalid example');
    const fromFile = resolveOwnStories(file.config, example('historias.md'));
    expect(fromFile?.ok && fromFile.stories.map((s) => s.key)).toEqual(['HU-1', 'HU-2']);
  });
});

describe('resolveOwnStories', () => {
  const config = { stories: 'docs/historias.md' };

  it('returns null without stories (the AI writes them)', () => {
    expect(resolveOwnStories({}, null)).toBeNull();
  });

  it('reports a missing or invalid file with an actionable detail', () => {
    const missing = resolveOwnStories(config, null);
    expect(missing).toEqual({
      ok: false,
      issue: { code: 'stories_missing', path: 'docs/historias.md' },
    });
    const invalid = resolveOwnStories(config, '## HU-2: Wrong start\nSome description here.');
    expect(invalid?.ok).toBe(false);
    if (invalid?.ok !== false) return;
    expect(storiesFailureDetail(invalid.issue)[0]).toEqual({
      storyKey: 'HU-2',
      message: 'Line 1: Expected "## HU-1: <title>" (stories go in order)',
    });
  });

  it('reads the stories file from the snapshot with a size cap', () => {
    const entry = (content: string) => ({
      path: 'docs/historias.md',
      content: Buffer.from(content),
      executable: false,
    });
    expect(storiesFileFromSnapshot(config, [entry('# x')])).toBe('# x');
    expect(storiesFileFromSnapshot(config, [entry('x'.repeat(40 * 1024))])).toBeNull();
    expect(storiesFileFromSnapshot(config, [])).toBeNull();
    expect(storiesFileFromSnapshot({}, [entry('# x')])).toBeNull();
  });
});

describe('failure detail (stored in lastFeedback)', () => {
  const detail = [{ storyKey: 'HU-1', message: 'No error case.' }];

  it('round-trips only for FAILED own-challenge reasons', () => {
    const lastFeedback = encodeFailureDetail(detail);
    expect(
      decodeFailureDetail({ status: 'FAILED', failureReason: 'stories_untestable', lastFeedback }),
    ).toEqual(detail);
    expect(
      decodeFailureDetail({ status: 'FAILED', failureReason: 'validation_failed', lastFeedback }),
    ).toBeUndefined();
    expect(
      decodeFailureDetail({
        status: 'GENERATING',
        failureReason: 'stories_untestable',
        lastFeedback,
      }),
    ).toBeUndefined();
  });

  it('ignores feedback that is not valid stored detail (e.g. AI regeneration text)', () => {
    for (const lastFeedback of ['The previous attempt broke these rules', '{"ownIssues":[]}']) {
      expect(
        decodeFailureDetail({
          status: 'FAILED',
          failureReason: 'own_stories_invalid',
          lastFeedback,
        }),
      ).toBeUndefined();
    }
  });
});

describe('ownStoryTestsErrors', () => {
  it('requires a contract, tests and a reference when the verdict is testable', async () => {
    const sample = await loadSampleOrgRepoChallenge();
    expect(ownStoryTestsErrors(sample)).toEqual([]);
    expect(
      ownStoryTestsErrors({ ...sample, contract: [], hiddenTests: [], referenceSolution: [] }),
    ).toHaveLength(3);
  });
});
