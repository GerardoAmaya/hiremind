import { describe, expect, it } from 'vitest';
import { pageSlice } from './use-paged-list';

describe('pageSlice', () => {
  const items = [1, 2, 3, 4, 5];
  it('returns the rows of a 1-based page', () => {
    expect(pageSlice(items, 1, 2)).toEqual([1, 2]);
    expect(pageSlice(items, 3, 2)).toEqual([5]);
    expect(pageSlice(items, 4, 2)).toEqual([]);
  });
});
