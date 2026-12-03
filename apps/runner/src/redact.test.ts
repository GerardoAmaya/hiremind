import { RUNNER_LOG_TAIL_MAX_CHARS } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { buildLogTail, createRedactor, truncate } from './redact.js';

const KEY = 'q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c=';
const SECRET = 'runner-shared-secret-with-enough-length';

describe('createRedactor', () => {
  const redact = createRedactor([KEY, SECRET, undefined, 'abc']);

  it('removes literal secret values from the environment', () => {
    const out = redact(`key=${KEY} secret=${SECRET}`);
    expect(out).not.toContain(KEY);
    expect(out).not.toContain(SECRET);
  });

  it('does not search for very short values (false positives)', () => {
    expect(redact('abc def')).toBe('abc def');
  });

  it('removes GitHub tokens of every kind', () => {
    for (const prefix of ['ghp', 'gho', 'ghu', 'ghs', 'ghr']) {
      const token = `${prefix}_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8`;
      expect(redact(`token ${token} end`)).not.toContain(token);
    }
    const pat = 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz';
    expect(redact(pat)).not.toContain(pat);
  });

  it('removes query strings from URLs (signatures) but keeps the path', () => {
    const url =
      'https://acct.r2.cloudflarestorage.com/bucket/tests.bin?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIA';
    const out = redact(`GET ${url} failed`);
    expect(out).toContain('https://acct.r2.cloudflarestorage.com/bucket/tests.bin?[REDACTED]');
    expect(out).not.toContain('deadbeef');
    expect(out).not.toContain('AKIA');
  });

  it('removes credentials embedded in URLs and authorization headers', () => {
    const out = redact(
      'https://x-access-token:s3cr3tvalue@github.com/org/repo.git AUTHORIZATION: basic eC1hY2Nlc3M= Bearer abcdefghijklmnopqrstuvwxyz',
    );
    expect(out).not.toContain('s3cr3tvalue');
    expect(out).not.toContain('eC1hY2Nlc3M=');
    expect(out).not.toContain('abcdefghijklmnopqrstuvwxyz');
  });

  it('removes encrypted blobs and HMAC signatures', () => {
    const out = redact(`hm1.${'A'.repeat(40)} t=1,v1=${'a'.repeat(64)}`);
    expect(out).not.toContain('A'.repeat(40));
    expect(out).not.toContain('a'.repeat(64));
  });
});

describe('buildLogTail', () => {
  it('redacts before cutting and keeps only the tail', () => {
    const redact = createRedactor([SECRET]);
    const raw = `${'x'.repeat(RUNNER_LOG_TAIL_MAX_CHARS)}\n${SECRET}\nlast line`;
    const tail = buildLogTail(raw, redact);
    expect(tail.length).toBeLessThanOrEqual(RUNNER_LOG_TAIL_MAX_CHARS);
    expect(tail.endsWith('last line')).toBe(true);
    expect(tail).not.toContain(SECRET);
  });
});

describe('truncate', () => {
  it('cuts long texts to the maximum length', () => {
    expect(truncate('abcdef', 4)).toHaveLength(4);
    expect(truncate('abc', 4)).toBe('abc');
  });
});
