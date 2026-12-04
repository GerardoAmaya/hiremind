import { describe, expect, it } from 'vitest';
import { bankView, codeSnapshot, defenseStatus } from '@/test/defense-fixtures';
import { coverage, groupQuestions, highlightView } from './detail';
import { defenseAction, defenseActionFromInterview, defenseRecovery } from './status';
import { initialViewerState, isAway, viewerReducer, type ViewerState } from './viewer';

const show = (path: string, startLine = 1, endLine = 2) =>
  ({
    type: 'message',
    message: { type: 'show_code', questionId: 'q1', path, startLine, endLine, atMs: 0 },
  }) as const;

describe('viewerReducer', () => {
  it('opens the first file with the snapshot and follows each highlight', () => {
    let s: ViewerState = viewerReducer(initialViewerState, {
      type: 'snapshot',
      snapshot: codeSnapshot(),
    });
    expect(s.view).toEqual({ kind: 'file', path: 'src/users/service.ts' });
    s = viewerReducer(s, show('src/users/repo.ts', 2, 3));
    expect(s.view).toEqual({ kind: 'file', path: 'src/users/repo.ts' });
    expect(s.pointed).toMatchObject({ path: 'src/users/repo.ts', startLine: 2, seq: 1 });
    expect(isAway(s)).toBe(false);
  });

  it('keeps a highlight that arrives before the snapshot and drops unknown files', () => {
    let s = viewerReducer(initialViewerState, show('src/users/repo.ts'));
    s = viewerReducer(s, { type: 'snapshot', snapshot: codeSnapshot() });
    expect(s.view).toEqual({ kind: 'file', path: 'src/users/repo.ts' });
    const before = s;
    s = viewerReducer(s, show('../etc/passwd'));
    expect(s).toBe(before);
  });

  it('browsing marks the candidate away and "back" bumps the sequence', () => {
    let s = viewerReducer(initialViewerState, { type: 'snapshot', snapshot: codeSnapshot() });
    s = viewerReducer(s, show('src/users/repo.ts'));
    s = viewerReducer(s, {
      type: 'browse',
      target: { kind: 'file', path: 'src/users/service.ts' },
    });
    expect(isAway(s)).toBe(true);
    s = viewerReducer(s, { type: 'back' });
    expect(isAway(s)).toBe(false);
    expect(s.pointed?.seq).toBe(2);
    // No se navega a lo que no existe.
    expect(viewerReducer(s, { type: 'browse', target: { kind: 'file', path: 'x.ts' } })).toBe(s);
  });
});

describe('defense status', () => {
  it('maps the candidate state to an action', () => {
    expect(defenseAction(defenseStatus({ state: 'READY' }))).toBe('start');
    expect(defenseAction(defenseStatus({ state: 'PREPARING' }))).toBe('preparing');
    expect(defenseAction(defenseStatus({ state: 'IN_PROGRESS', reconnectsLeft: 0 }))).toBe(
      'contact',
    );
    expect(defenseActionFromInterview('DEFENSE')).toBeNull();
    expect(defenseActionFromInterview('CHALLENGE')).toBe('locked');
  });

  it('decides recovery after a drop from the defense summary', () => {
    expect(defenseRecovery(defenseStatus({ roundStatus: null }))).toBe('reconnect');
    expect(
      defenseRecovery(
        defenseStatus({ state: 'IN_PROGRESS', roundStatus: 'IN_PROGRESS', reconnectsLeft: 0 }),
      ),
    ).toBe('contact');
    expect(defenseRecovery(defenseStatus({ state: 'COMPLETED', roundStatus: 'COMPLETED' }))).toBe(
      'finished',
    );
  });
});

describe('recruiter helpers', () => {
  it('groups questions and computes coverage', () => {
    const groups = groupQuestions(bankView().questions);
    expect(groups.selected.map((q) => q.id)).toEqual(['q1', 'q2', 'q3']);
    expect(groups.discarded.map((q) => q.id)).toEqual(['q4']);
    expect(
      coverage({
        keyPoints: [
          { index: 0, covered: true, evidence: [] },
          { index: 1, covered: false, evidence: [] },
        ],
      } as never),
    ).toBe(0.5);
  });

  it('finds the anchor excerpt that contains a highlight', () => {
    const view = highlightView(bankView(), {
      kind: 'code',
      seq: 0,
      questionId: 'q3',
      path: 'src/users/repo.ts',
      startLine: 2,
      endLine: 2,
      atMs: 0,
    });
    expect(view).toMatchObject({
      kind: 'code',
      startLine: 1,
      highlight: { startLine: 2, endLine: 2 },
    });
    expect(
      highlightView(bankView(), {
        kind: 'code',
        seq: 0,
        questionId: 'q1',
        path: 'src/db.ts',
        startLine: 1,
        endLine: 1,
        atMs: 0,
      }),
    ).toBeNull();
  });
});
