import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  decodeBundle,
  decryptHiddenTests,
  encodeBundle,
  encryptHiddenTests,
  signBody,
  verifyBodySignature,
} from './challenge-codec.js';

const key = randomBytes(32).toString('base64');
const files = [{ path: 'hidden-tests/hu1.test.ts', content: "it('[HU-1][AC-1] works', () => {})" }];
const challengeId = '0193a2b4-0000-7000-8000-000000000001';

describe('challenge codec', () => {
  it('round-trips a bundle', () => {
    expect(decodeBundle(encodeBundle(files))).toEqual(files);
  });

  it('rejects unsafe paths and duplicates', () => {
    const bad = gzipSync(JSON.stringify({ v: 1, files: [{ path: '../etc/passwd', content: '' }] }));
    expect(() => decodeBundle(bad)).toThrow();
    const dup = gzipSync(JSON.stringify({ v: 1, files: [files[0], files[0]] }));
    expect(() => decodeBundle(dup)).toThrow('bundle_duplicate_path');
  });

  it('rejects gzip bombs', () => {
    const bomb = gzipSync(Buffer.alloc(5 * 1024 * 1024, 0x20));
    expect(() => decodeBundle(bomb)).toThrow();
  });

  it('encrypts and decrypts hidden tests bound to the challenge', () => {
    const blob = encryptHiddenTests(files, key, challengeId);
    expect(blob.startsWith('hm1.')).toBe(true);
    expect(blob).not.toContain('HU-1');
    expect(decryptHiddenTests(blob, key, challengeId)).toEqual(files);
    expect(() => decryptHiddenTests(blob, key, '0193a2b4-0000-7000-8000-000000000002')).toThrow();
    expect(() =>
      decryptHiddenTests(blob, randomBytes(32).toString('base64'), challengeId),
    ).toThrow();
  });

  it('detects tampering', () => {
    const blob = encryptHiddenTests(files, key, challengeId);
    const raw = Buffer.from(blob.slice(4), 'base64url');
    raw[20] = (raw[20] ?? 0) ^ 1;
    expect(() =>
      decryptHiddenTests('hm1.' + raw.toString('base64url'), key, challengeId),
    ).toThrow();
  });

  it('signs and verifies bodies with skew limit', () => {
    const now = 1_800_000_000;
    const sig = signBody('s3cret', '{"a":1}', now);
    expect(verifyBodySignature('s3cret', '{"a":1}', sig, 300, now)).toBe(true);
    expect(verifyBodySignature('s3cret', '{"a":2}', sig, 300, now)).toBe(false);
    expect(verifyBodySignature('other', '{"a":1}', sig, 300, now)).toBe(false);
    expect(verifyBodySignature('s3cret', '{"a":1}', sig, 300, now + 301)).toBe(false);
    expect(verifyBodySignature('s3cret', '{"a":1}', undefined)).toBe(false);
  });
});
