import { describe, expect, it } from 'vitest';
import { comparison, reportView, UUID } from '@/test/report-fixtures';
import {
  buildAdjustment,
  contributions,
  formatScore,
  gradeNavFor,
  nextSort,
  parseRetentionDays,
  sortComparison,
} from './report';

describe('buildAdjustment', () => {
  const view = reportView();
  const reason = 'Repository filters by tenant already.';

  it('builds a part adjustment with the current version', () => {
    expect(
      buildAdjustment(view, { target: 'review', score: '75,5', revert: false }, reason),
    ).toEqual({
      ok: true,
      body: { version: 3, target: 'review', score: 75.5, reason },
    });
  });

  it('rejects scores with more than one decimal or out of range', () => {
    for (const score of ['75.55', '101', '-1', 'abc', '']) {
      expect(buildAdjustment(view, { target: 'tests', score, revert: false }, reason)).toEqual({
        ok: false,
        error: 'score',
      });
    }
  });

  it('requires a reason of at least 10 characters', () => {
    expect(
      buildAdjustment(view, { target: 'tests', score: '50', revert: false }, '  short  '),
    ).toEqual({
      ok: false,
      error: 'reason',
    });
  });

  it('refuses no-op changes and sends null to revert', () => {
    expect(buildAdjustment(view, { target: 'verdict', verdict: 'HIRE' }, reason)).toEqual({
      ok: false,
      error: 'unchanged',
    });
    const adjusted = reportView({
      verdictAdjusted: true,
      parts: view.parts.map((p) => (p.key === 'tests' ? { ...p, adjusted: true, score: 90 } : p)),
    });
    expect(buildAdjustment(adjusted, { target: 'verdict', verdict: 'revert' }, reason)).toEqual({
      ok: true,
      body: { version: 3, target: 'verdict', verdict: null, reason },
    });
    expect(buildAdjustment(adjusted, { target: 'tests', score: '', revert: true }, reason)).toEqual(
      {
        ok: true,
        body: { version: 3, target: 'tests', score: null, reason },
      },
    );
  });
});

describe('scores', () => {
  it('formats with at most one decimal and computes points per part', () => {
    expect(formatScore(72.44)).toBe('72.4');
    expect(formatScore(80)).toBe('80');
    expect(formatScore(null)).toBe('—');
    expect(contributions(reportView().parts)).toEqual({
      behavioral: 16,
      tests: 22.2,
      review: 16.68,
      defense: 17.5,
      technical: 0,
    });
  });
});

describe('gradeNavFor', () => {
  it('maps each evidence kind to the tab and item of its template', () => {
    expect(
      gradeNavFor({ kind: 'test_criterion', storyKey: 'HU-2', criterionKey: 'AC 1' }, 'API'),
    ).toEqual({
      tab: 'tests',
      domId: 'ev-test-HU-2-AC_1',
    });
    expect(gradeNavFor({ kind: 'review_comment', commentId: UUID(1) }, 'QA')).toEqual({
      tab: 'review',
      commentId: UUID(1),
    });
    expect(gradeNavFor({ kind: 'rubric_criterion', key: 'R-2' }, 'HR')).toEqual({
      tab: 'rubric',
      domId: 'grade-rubric-crit-R-2',
    });
    expect(gradeNavFor({ kind: 'rubric_criterion', key: 'R-1' }, 'AUDIT')).toEqual({
      tab: 'writing',
      domId: 'grade-writing-crit-R-1',
    });
    expect(gradeNavFor({ kind: 'qa_bug', bugKey: 'BUG-3' }, 'QA')).toEqual({
      tab: 'bugs',
      domId: 'ev-qa-BUG-3',
    });
    expect(gradeNavFor({ kind: 'qa_bug', bugKey: 'BUG-3' }, 'API')).toBeNull();
  });
});

describe('comparison sort', () => {
  const items = comparison().items;
  const names = (key: Parameters<typeof sortComparison>[1], dir: 'ascending' | 'descending') =>
    sortComparison(items, key, dir).map((i) => i.candidateName);

  it('keeps unscored rows last in both directions', () => {
    expect(names('score', 'descending')).toEqual(['Grace', 'Ada', 'Linus', 'Barbara']);
    expect(names('score', 'ascending')).toEqual(['Linus', 'Ada', 'Grace', 'Barbara']);
    expect(names('verdict', 'descending')).toEqual(['Grace', 'Ada', 'Linus', 'Barbara']);
  });

  it('toggles direction and starts text ascending, numbers descending', () => {
    expect(nextSort({ key: 'score', direction: 'descending' }, 'score').direction).toBe(
      'ascending',
    );
    expect(nextSort({ key: 'score', direction: 'descending' }, 'name').direction).toBe('ascending');
    expect(nextSort({ key: 'name', direction: 'ascending' }, 'tests').direction).toBe('descending');
  });
});

describe('parseRetentionDays', () => {
  it('accepts whole days within the contract range', () => {
    expect(parseRetentionDays('90')).toBe(90);
    expect(parseRetentionDays('7')).toBe(7);
    expect(parseRetentionDays('730')).toBe(730);
    expect(parseRetentionDays('6')).toBeNull();
    expect(parseRetentionDays('731')).toBeNull();
    expect(parseRetentionDays('9.5')).toBeNull();
  });
});
