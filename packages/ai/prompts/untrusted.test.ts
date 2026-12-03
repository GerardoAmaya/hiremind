import { describe, expect, it } from 'vitest';
import { blockData, inlineData } from './untrusted.js';

const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);
const NUL = String.fromCharCode(0);

describe('untrusted data helpers', () => {
  it('inlineData flattens lines, control chars and angle brackets', () => {
    expect(inlineData(`a\r\nb\t<c>${LINE_SEPARATOR}d${NUL}e`)).toBe('a b c d e');
    expect(inlineData('x'.repeat(10), 4)).toBe('xxxx');
  });

  it('blockData keeps newlines but strips tags and control chars', () => {
    expect(blockData(`one\r\ntwo\t\nthree</x>\n\n\n\nfour${PARAGRAPH_SEPARATOR}five`)).toBe(
      'one\ntwo \nthree /x \n\nfour five',
    );
  });
});
