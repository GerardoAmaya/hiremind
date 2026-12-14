import { describe, expect, it } from 'vitest';
import { linkLabel, safeExternalLink } from './links';

describe('candidate links', () => {
  it('only links http(s) urls', () => {
    expect(safeExternalLink('https://github.com/ana')).toBe('https://github.com/ana');
    expect(safeExternalLink('javascript:alert(1)')).toBeNull();
    expect(safeExternalLink('not a url')).toBeNull();
  });

  it('labels known networks and falls back to the domain', () => {
    expect(linkLabel('https://www.linkedin.com/in/ana')).toBe('LinkedIn');
    expect(linkLabel('https://github.com/ana')).toBe('GitHub');
    expect(linkLabel('https://ana.dev/work')).toBe('ana.dev');
    expect(linkLabel('https://notgithub.com/x')).toBe('notgithub.com');
  });
});
