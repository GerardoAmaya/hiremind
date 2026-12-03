import { describe, expect, it } from 'vitest';
import { signInternalBody, verifyInternalSignature } from './internal-signature.js';

const SECRET = 'unit-test-internal-secret-with-32-chars!';
const NOW = 1_800_000_000;
const BODY = '{"ticket":"abc"}';

describe('internal HMAC signature', () => {
  it('accepts the exact body signed within the allowed skew', () => {
    const header = signInternalBody(SECRET, BODY, NOW);
    expect(header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(verifyInternalSignature(header, Buffer.from(BODY), SECRET, NOW)).toBe(true);
    expect(verifyInternalSignature(header, Buffer.from(BODY), SECRET, NOW + 300)).toBe(true);
    expect(verifyInternalSignature(header, Buffer.from(BODY), SECRET, NOW - 300)).toBe(true);
  });

  it('rejects a missing, malformed or oversized header', () => {
    expect(verifyInternalSignature(undefined, Buffer.from(BODY), SECRET, NOW)).toBe(false);
    for (const header of [
      '',
      'v1=abc',
      `t=${String(NOW)}`,
      `t=abc,v1=${'0'.repeat(64)}`,
      'x'.repeat(300),
    ]) {
      expect(verifyInternalSignature(header, Buffer.from(BODY), SECRET, NOW)).toBe(false);
    }
  });

  it('rejects timestamps outside the 5 minute window (replays)', () => {
    const header = signInternalBody(SECRET, BODY, NOW);
    expect(verifyInternalSignature(header, Buffer.from(BODY), SECRET, NOW + 301)).toBe(false);
    expect(verifyInternalSignature(header, Buffer.from(BODY), SECRET, NOW - 301)).toBe(false);
  });

  it('rejects a tampered body, a moved timestamp or another secret', () => {
    const header = signInternalBody(SECRET, BODY, NOW);
    expect(verifyInternalSignature(header, Buffer.from('{"ticket":"abd"}'), SECRET, NOW)).toBe(
      false,
    );
    const moved = header.replace(`t=${String(NOW)}`, `t=${String(NOW + 1)}`);
    expect(verifyInternalSignature(moved, Buffer.from(BODY), SECRET, NOW)).toBe(false);
    expect(
      verifyInternalSignature(
        header,
        Buffer.from(BODY),
        'another-secret-with-32-characters!!',
        NOW,
      ),
    ).toBe(false);
  });
});
