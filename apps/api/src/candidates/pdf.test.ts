import { CV_MAX_BYTES } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../common/api-error.js';
import { candidateCvKey } from '../storage/storage.service.js';
import { assertPdf, isPdf } from './pdf.js';

const encode = (s: string) => new TextEncoder().encode(s);

function statusOf(fn: () => void): number | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error instanceof ApiError ? error.getStatus() : -1;
  }
}

describe('CV validation', () => {
  it('accepts only the %PDF- magic bytes', () => {
    expect(isPdf(encode('%PDF-1.7\n...'))).toBe(true);
    expect(isPdf(encode('%PDF'))).toBe(false);
    expect(isPdf(encode(' %PDF-1.7'))).toBe(false);
    expect(isPdf(encode('PK\u0003\u0004 docx'))).toBe(false);
    expect(isPdf(new Uint8Array())).toBe(false);
  });

  it('maps a non-PDF to 415 and an oversized file to 413', () => {
    expect(
      statusOf(() => {
        assertPdf(encode('GIF89a'));
      }),
    ).toBe(415);
    const big = new Uint8Array(CV_MAX_BYTES + 1);
    big.set(encode('%PDF-1.7'));
    expect(
      statusOf(() => {
        assertPdf(big);
      }),
    ).toBe(413);
    expect(
      statusOf(() => {
        assertPdf(encode('%PDF-1.7 ok'));
      }),
    ).toBeUndefined();
  });

  it('builds random storage keys that never come from user input', () => {
    const org = '0193a000-0000-7000-8000-000000000001';
    const a = candidateCvKey(org);
    const b = candidateCvKey(org);
    expect(a).toMatch(new RegExp(`^${org}/candidates/[0-9a-f-]{36}\\.pdf$`));
    expect(a).not.toBe(b);
    expect(() => candidateCvKey('../../etc')).toThrow();
  });
});
