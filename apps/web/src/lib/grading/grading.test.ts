import { gradeViewSchema, qaBugScore, type GradeEvent } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import {
  accountingGrade,
  codeGrade,
  diffFiles,
  hrGrade,
  productGrade,
  qaGrade,
  qaPart,
  reviewComments,
} from '@/test/grading-fixtures';
import {
  buildFileTree,
  commitSlots,
  DIFF_PAGE_ROWS,
  diffRows,
  filterBySeverity,
  gradeFamily,
  mergeEvents,
  partLedger,
  placeComments,
  qaMath,
  rowsToShowLine,
  safePullRequestUrl,
  sizeCells,
  skippedAiParts,
  stepIndex,
  stepTrack,
  truncate,
} from './grading';

const ev = (seq: number, step: GradeEvent['step'], level: GradeEvent['level'] = 'info') => ({
  seq,
  at: '2026-12-03T10:00:00.000Z',
  step,
  level,
  message: `m${seq}`,
});

describe('fixtures', () => {
  it('match the F5 contract', () => {
    for (const grade of [codeGrade(), qaGrade(), productGrade(), hrGrade(), accountingGrade()]) {
      expect(gradeViewSchema.safeParse(grade).success).toBe(true);
    }
  });
});

describe('progress', () => {
  it('merges events by seq, in order, without duplicates', () => {
    const merged = mergeEvents(
      [ev(1, 'queued'), ev(2, 'runner_dispatched')],
      [ev(2, 'runner_dispatched'), ev(3, 'runner_completed')],
    );
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it('ticks steps: done with event, first missing is active while live', () => {
    const rows = stepTrack('code', [ev(1, 'queued'), ev(2, 'runner_dispatched')], 'RUNNING');
    expect(rows.slice(0, 3).map((r) => r.state)).toEqual(['done', 'done', 'active']);
    expect(rows.at(-1)?.state).toBe('pending');
  });

  it('marks the current step failed and warns on warn events', () => {
    const rows = stepTrack(
      'deliverable',
      [ev(1, 'queued', 'warn'), ev(2, 'failed', 'error')],
      'FAILED',
    );
    expect(rows.map((r) => [r.step, r.state])).toEqual([
      ['queued', 'warn'],
      ['rubric', 'failed'],
      ['finalized', 'pending'],
    ]);
    expect(rows[1]?.message).toBe('m2');
  });

  it('inserts pr_posted before finalized when it shows up', () => {
    const rows = stepTrack('code', [ev(1, 'pr_posted')], 'RUNNING');
    expect(rows.map((r) => r.step).slice(-2)).toEqual(['pr_posted', 'finalized']);
  });

  it('maps templates to families', () => {
    expect(gradeFamily('FULLSTACK')).toBe('code');
    expect(gradeFamily('HR')).toBe('deliverable');
    expect(gradeFamily('AUDIT')).toBe('case');
  });
});

describe('overview', () => {
  it('lists skipped AI parts with their controlled error code', () => {
    expect(skippedAiParts(accountingGrade())).toEqual([
      { key: 'caseWriting', errorCode: 'budget_exceeded' },
    ]);
  });

  it('renormalizes weights over the parts with a score', () => {
    const ledger = partLedger(accountingGrade().parts);
    expect(ledger.map((r) => r.effectiveWeight)).toEqual([85.7, 0, 14.3]);
    expect(ledger[0]?.contribution).toBe(64.3);
    expect(ledger[1]?.contribution).toBeNull();
  });
});

describe('code review', () => {
  it('orders comments by diff file and line and anchors them', () => {
    const placed = placeComments(reviewComments, diffFiles);
    expect(placed.map((c) => `${c.fileIndex}:${c.line}`)).toEqual(['0:4', '0:8', '1:3', '1:10']);
    expect(placed.every((c) => c.anchored)).toBe(true);
    const outside = placeComments(
      [
        { ...reviewComments[0]!, path: 'src/other.ts' },
        { ...reviewComments[1]!, line: 99 },
      ],
      diffFiles,
    );
    expect(outside.map((c) => [c.fileIndex, c.anchored])).toEqual([
      [1, false],
      [-1, false],
    ]);
  });

  it('filters by severity', () => {
    expect(filterBySeverity(reviewComments, ['HIGH', 'INFO']).map((c) => c.severity)).toEqual([
      'HIGH',
      'INFO',
    ]);
  });

  it('cycles j/k through comments', () => {
    expect(stepIndex(null, 3, 1)).toBe(0);
    expect(stepIndex(null, 3, -1)).toBe(2);
    expect(stepIndex(2, 3, 1)).toBe(0);
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(null, 0, 1)).toBeNull();
  });

  it('builds a compressed file tree, folders first', () => {
    const tree = buildFileTree(diffFiles);
    expect(tree.map((n) => n.name)).toEqual(['src/orders', 'test']);
    expect(tree[0]?.children.map((n) => n.name)).toEqual([
      'orders.controller.ts',
      'orders.service.ts',
    ]);
  });

  it('pages rows and expands to show a target line', () => {
    const big = {
      ...diffFiles[1]!,
      hunks: [
        {
          ...diffFiles[1]!.hunks[0]!,
          lines: Array.from({ length: 500 }, (_, i) => ({
            kind: 'add' as const,
            oldLine: null,
            newLine: i + 1,
            text: `l${i}`,
          })),
        },
      ],
    };
    const rows = diffRows(big);
    expect(rows).toHaveLength(501);
    expect(rowsToShowLine(rows, 10, DIFF_PAGE_ROWS)).toBe(DIFF_PAGE_ROWS);
    expect(rowsToShowLine(rows, 450, DIFF_PAGE_ROWS)).toBe(501);
  });

  it('links only to github.com pull requests over https', () => {
    expect(safePullRequestUrl('https://github.com/acme/repo/pull/7')).toBe(
      'https://github.com/acme/repo/pull/7',
    );
    expect(safePullRequestUrl('javascript:alert(1)')).toBeNull();
    expect(safePullRequestUrl('https://evil.com/acme/repo/pull/7')).toBeNull();
    expect(safePullRequestUrl('https://github.com/acme/repo/issues/7')).toBeNull();
  });
});

describe('signals', () => {
  it('scales commit sizes logarithmically and buckets by time', () => {
    expect(sizeCells(0, 100, 10)).toBe(0);
    expect(sizeCells(1, 1000, 10)).toBe(1);
    expect(sizeCells(1000, 1000, 10)).toBe(10);
    const items = codeGrade().static!.signals!.commits!.items;
    const slots = commitSlots(items, 4);
    expect(slots[0]?.commits).toHaveLength(1);
    expect(slots[3]?.commits).toHaveLength(1);
    expect(truncate('abcdef', 4)).toBe('abc…');
  });

  it('explains the QA score with the same math as the contract', () => {
    const math = qaMath(qaPart);
    const expected = qaBugScore(qaPart.bugs, qaPart.falsePositives.length);
    expect(math.score).toBe(expected.score);
    expect(math.bySeverity.find((s) => s.severity === 'HIGH')).toMatchObject({
      caught: 1,
      total: 1,
      weight: 3,
    });
    expect(math.capped).toBe(false);
  });
});
