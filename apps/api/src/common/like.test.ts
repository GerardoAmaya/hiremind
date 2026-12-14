import { describe, expect, it } from 'vitest';
import { likeLiteral } from './like.js';

describe('likeLiteral', () => {
  it('escapes LIKE wildcards and the escape character', () => {
    expect(likeLiteral('100%_a\\b')).toBe('100\\%\\_a\\\\b');
    expect(likeLiteral('Backend Engineer')).toBe('Backend Engineer');
  });
});
