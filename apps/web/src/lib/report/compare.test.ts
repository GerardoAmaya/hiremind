import { describe, expect, it } from 'vitest';
import { compareItem, comparisonData, UUID } from '@/test/compare-fixtures';
import { reportView } from '@/test/report-fixtures';
import {
  bestIndexes,
  defaultSelection,
  evidenceParam,
  interviewEvidenceHref,
  jobIdFromPath,
  nextRankSort,
  parseEvidenceParam,
  parseSelection,
  partKeysOf,
  partWeight,
  resolveEvidencePointer,
  selectedItems,
  sortRanking,
  toggleSelection,
  verdictRank,
} from './compare';

describe('compare: parts are read from the reports, never a fixed list', () => {
  it('collects the union of part keys in the order the reports store them', () => {
    const a = compareItem(1, 'A', 80, {});
    const b = compareItem(2, 'B', 70, {});
    const onlyTwo = {
      ...a,
      parts: a.parts.filter((p) => p.key === 'tests' || p.key === 'defense'),
    };
    expect(partKeysOf([onlyTwo])).toEqual(['tests', 'defense']);
    expect(partKeysOf([onlyTwo, b])).toEqual(['tests', 'defense', 'behavioral', 'review']);
    expect(partWeight([a], 'tests')).toBe(30);
    expect(partWeight([onlyTwo], 'review')).toBeNull();
  });
});

describe('compare: best value per row', () => {
  it('marks the highest value, ties included', () => {
    expect([...bestIndexes([70, 84, 61])]).toEqual([1]);
    expect([...bestIndexes([84, 84, 61])]).toEqual([0, 1]);
  });

  it('marks nothing when everyone ties or there is nothing to compare', () => {
    expect(bestIndexes([70, 70, 70]).size).toBe(0);
    expect(bestIndexes([70, null]).size).toBe(0);
    expect(bestIndexes([null, null]).size).toBe(0);
    // Con valores y huecos: el valor gana a "sin puntaje".
    expect([...bestIndexes([70, 70, null])]).toEqual([0, 1]);
  });

  it('ranks verdicts from best to worst', () => {
    expect(verdictRank('STRONG_HIRE')).toBeGreaterThan(verdictRank('HIRE') ?? 0);
    expect(verdictRank('NO_HIRE')).toBeGreaterThan(verdictRank('STRONG_NO_HIRE') ?? 0);
    expect(verdictRank(null)).toBeNull();
  });
});

describe('compare: selection', () => {
  const items = comparisonData().items;
  const ids = items.map((i) => i.interviewId);

  it('defaults to the top three by weighted score', () => {
    expect(defaultSelection(items)).toEqual(ids.slice(0, 3));
    expect(parseSelection(null, items)).toEqual(ids.slice(0, 3));
  });

  it('accepts only known ids from the URL (whitelist), without duplicates and up to four', () => {
    const raw = [ids[4], ids[1], ids[1], UUID(999), '<script>', ids[0], ids[2], ids[3]].join(',');
    expect(parseSelection(raw, items)).toEqual([ids[4], ids[1], ids[0], ids[2]]);
    // Menos de dos válidos: vuelve a la selección por defecto.
    expect(parseSelection(`${ids[4] ?? ''},nope`, items)).toEqual(ids.slice(0, 3));
  });

  it('toggles within the maximum and keeps the ranking order for columns', () => {
    const four = ids.slice(0, 4);
    expect(toggleSelection(four, ids[4] ?? '')).toEqual(four);
    expect(toggleSelection(four, ids[0] ?? '')).toEqual(ids.slice(1, 4));
    expect(selectedItems(items, [ids[3] ?? '', ids[0] ?? '']).map((i) => i.candidateName)).toEqual([
      'Grace',
      'Barbara',
    ]);
  });
});

describe('compare: ranking sort', () => {
  const items = comparisonData().items;
  it('sorts by score with unscored last in both directions', () => {
    const desc = sortRanking(items, 'score', 'descending').map((i) => i.candidateName);
    expect(desc).toEqual(['Grace', 'Ada', 'Linus', 'Barbara', 'Ken']);
    const asc = sortRanking(items, 'score', 'ascending').map((i) => i.candidateName);
    expect(asc).toEqual(['Barbara', 'Linus', 'Ada', 'Grace', 'Ken']);
  });

  it('sorts by a part and by name', () => {
    const defense = sortRanking(items, 'part:defense', 'descending').map((i) => i.candidateName);
    expect(defense).toEqual(['Grace', 'Ada', 'Barbara', 'Ken', 'Linus']);
    const byName = sortRanking(items, 'name', 'ascending').map((i) => i.candidateName);
    expect(byName).toEqual(['Ada', 'Barbara', 'Grace', 'Ken', 'Linus']);
  });

  it('starts text ascending, numbers descending, and flips on repeat', () => {
    const current = { key: 'score' as const, direction: 'descending' as const };
    expect(nextRankSort(current, 'name')).toEqual({ key: 'name', direction: 'ascending' });
    expect(nextRankSort(current, 'score')).toEqual({ key: 'score', direction: 'ascending' });
  });
});

describe('compare: evidence deep link', () => {
  it('round-trips the pointer and rejects anything else', () => {
    const pointer = { side: 'concerns' as const, finding: 2, evidence: 1 };
    expect(evidenceParam(pointer)).toBe('c.2.1');
    expect(parseEvidenceParam('c.2.1')).toEqual(pointer);
    for (const bad of [null, '', 'x.0.0', 's.0', 's.0.0.0', 's.-1.0', 's.0.0;alert(1)']) {
      expect(parseEvidenceParam(bad)).toBeNull();
    }
    expect(interviewEvidenceHref(UUID(1), { side: 'strengths', finding: 0, evidence: 1 })).toBe(
      `/app/interviews/${UUID(1)}?ev=s.0.1#report`,
    );
  });

  it('resolves the evidence inside the report narrative, or null if it no longer exists', () => {
    const { narrative } = reportView();
    const evidence = resolveEvidencePointer(narrative, {
      side: 'strengths',
      finding: 0,
      evidence: 1,
    });
    expect(evidence?.ref.kind).toBe('test_criterion');
    expect(
      resolveEvidencePointer(narrative, { side: 'concerns', finding: 9, evidence: 0 }),
    ).toBeNull();
    expect(resolveEvidencePointer(null, { side: 'concerns', finding: 0, evidence: 0 })).toBeNull();
  });
});

describe('compare: command palette context', () => {
  it('detects the open job from the path', () => {
    expect(jobIdFromPath(`/app/jobs/${UUID(5)}`)).toBe(UUID(5));
    expect(jobIdFromPath(`/app/jobs/${UUID(5)}/compare`)).toBe(UUID(5));
    expect(jobIdFromPath('/app/jobs/new')).toBeNull();
    expect(jobIdFromPath('/app/jobs')).toBeNull();
    expect(jobIdFromPath(`/app/interviews/${UUID(5)}`)).toBeNull();
  });
});
