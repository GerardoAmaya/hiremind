import { describe, expect, it } from 'vitest';
import {
  emptyEditor,
  fromDraft,
  moveStoryTo,
  readBackup,
  shouldRestore,
  toDraft,
  validateDeliverable,
} from './deliverable';
import { challengePathFor } from '../challenge/challenge';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => {
      data.clear();
    },
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => {
      data.delete(k);
    },
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

describe('deliverable model', () => {
  it('round-trips a draft and turns one-per-line lists into arrays clipped to the contract', () => {
    const state = {
      ...fromDraft({ mvp: 'x', risks: ['a', 'b'] }),
      outOfScope: ' one \n\n two \n' + 'z'.repeat(400),
    };
    const draft = toDraft(state);
    expect(draft.risks).toEqual(['a', 'b']);
    expect(draft.outOfScope?.[0]).toBe('one');
    expect(draft.outOfScope?.[2]).toHaveLength(300);
    expect(draft.stories?.[0]).not.toHaveProperty('estimate');
  });

  it('moves stories within bounds', () => {
    const base = emptyEditor();
    const three = {
      ...base,
      stories: [0, 1, 2].map((n) => ({ ...base.stories[0]!, id: `s${n}` })),
    };
    expect(moveStoryTo(three, 0, 5).stories.map((s) => s.id)).toEqual(['s1', 's2', 's0']);
    expect(moveStoryTo(three, 1, 1)).toBe(three);
  });

  it('reports field-level issues keyed by path', () => {
    const result = validateDeliverable(emptyEditor());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.stories).toEqual({ kind: 'tooFewStories', min: 3 });
    expect(result.errors.mvp).toEqual({ kind: 'tooShort', min: 20 });
  });

  it('only restores a valid backup that is newer than the server', () => {
    const storage = memoryStorage({
      'hm:deliverable:i1': JSON.stringify({
        editedAt: '2026-12-03T10:00:00.000Z',
        draft: { mvp: 'm' },
      }),
      'hm:deliverable:bad': JSON.stringify({ editedAt: 'x', draft: { mvp: 1 } }),
    });
    const backup = readBackup(storage, 'i1');
    expect(backup?.draft.mvp).toBe('m');
    expect(readBackup(storage, 'bad')).toBeNull();
    expect(shouldRestore(backup, null)).toBe(true);
    expect(shouldRestore(backup, '2026-12-03T09:00:00.000Z')).toBe(true);
    expect(shouldRestore(backup, '2026-12-03T11:00:00.000Z')).toBe(false);
  });

  it('routes the candidate challenge step by type and template', () => {
    expect(challengePathFor({ challengeType: 'DELIVERABLE' })).toBe('/i/deliverable');
    expect(challengePathFor({ template: 'QA' })).toBe('/i/challenge');
    expect(challengePathFor(undefined)).toBe('/i/challenge');
  });
});
