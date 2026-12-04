import { describe, expect, it } from 'vitest';
import {
  childEnv,
  decodeRequestB64,
  InvalidEnvError,
  InvalidRequestError,
  parseEnv,
  parseRequest,
} from './request.js';

const valid = {
  runId: '0b9f0a52-3a0e-4d8e-9a43-6a2b1f3c9d10',
  challengeId: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
  purpose: 'VALIDATE_REFERENCE',
  template: 'API',
  workspace: { kind: 'bundle', url: 'https://r2.example.com/b.gz?sig=1' },
  hiddenTestsUrl: 'https://r2.example.com/t.bin?sig=2',
  callbackUrl: 'https://api.example.com/internal/v1/runner/runs/x/result',
};

describe('parseRequest', () => {
  it('accepts a valid bundle request', () => {
    expect(parseRequest(JSON.stringify(valid)).runId).toBe(valid.runId);
  });

  it('accepts a valid repo request', () => {
    const req = {
      ...valid,
      purpose: 'GRADE',
      workspace: { kind: 'repo', fullName: 'hiremind-challenges/c-123', sha: 'a'.repeat(40) },
    };
    expect(parseRequest(JSON.stringify(req)).workspace.kind).toBe('repo');
  });

  it.each([
    ['invalid JSON', '{'],
    ['missing challengeId', JSON.stringify({ ...valid, challengeId: undefined })],
    ['unknown field', JSON.stringify({ ...valid, extra: 1 })],
    ['bad purpose', JSON.stringify({ ...valid, purpose: 'HACK' })],
    [
      'repo name with shell characters',
      JSON.stringify({
        ...valid,
        workspace: { kind: 'repo', fullName: 'org/repo;rm -rf', sha: 'a'.repeat(40) },
      }),
    ],
    [
      'short sha',
      JSON.stringify({ ...valid, workspace: { kind: 'repo', fullName: 'o/r', sha: 'abc' } }),
    ],
    ['http URL', JSON.stringify({ ...valid, callbackUrl: 'http://api.example.com/x' })],
    ['file URL', JSON.stringify({ ...valid, hiddenTestsUrl: 'file:///etc/passwd' })],
    [
      'http reference app',
      JSON.stringify({ ...valid, referenceAppUrl: 'http://r2.example.com/a' }),
    ],
    ['short baseSha', JSON.stringify({ ...valid, baseSha: 'abc' })],
    ['too large', JSON.stringify({ ...valid, pad: 'x'.repeat(20_000) })],
  ])('rejects %s', (_label, raw) => {
    expect(() => parseRequest(raw)).toThrow(InvalidRequestError);
  });

  it('allows http only when explicitly enabled (local tests)', () => {
    const raw = JSON.stringify({ ...valid, callbackUrl: 'http://127.0.0.1:9999/cb' });
    expect(() => parseRequest(raw)).toThrow(InvalidRequestError);
    expect(parseRequest(raw, true).callbackUrl).toBe('http://127.0.0.1:9999/cb');
  });

  it('never echoes the request content in the error', () => {
    try {
      parseRequest(JSON.stringify({ ...valid, runId: 'secret-looking-value' }));
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).not.toContain('secret-looking-value');
      expect((err as Error).message).toContain('runId');
    }
  });
});

describe('decodeRequestB64', () => {
  it('decodes base64url', () => {
    const b64 = Buffer.from(JSON.stringify(valid)).toString('base64url');
    expect(parseRequest(decodeRequestB64(b64)).runId).toBe(valid.runId);
  });

  it('rejects characters outside base64url and empty input', () => {
    expect(() => decodeRequestB64('abc$(id)')).toThrow(InvalidRequestError);
    expect(() => decodeRequestB64('')).toThrow(InvalidRequestError);
  });
});

describe('parseEnv', () => {
  const env = {
    HIDDEN_TESTS_KEY: Buffer.alloc(32, 7).toString('base64'),
    RUNNER_SHARED_SECRET: 's'.repeat(32),
  };

  it('accepts the required variables', () => {
    expect(parseEnv(env).GITHUB_TOKEN).toBeUndefined();
  });

  it('reports missing variables by name only', () => {
    try {
      parseEnv({ RUNNER_SHARED_SECRET: 'short' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidEnvError);
      expect((err as InvalidEnvError).variables).toEqual([
        'HIDDEN_TESTS_KEY',
        'RUNNER_SHARED_SECRET',
      ]);
      expect((err as Error).message).not.toContain('short');
    }
  });
});

describe('childEnv', () => {
  it('drops the runner secrets from the environment of child processes', () => {
    const out = childEnv({
      PATH: '/usr/bin',
      HIDDEN_TESTS_KEY: 'k',
      RUNNER_SHARED_SECRET: 's',
      GITHUB_TOKEN: 't',
    });
    expect(out).toEqual({ PATH: '/usr/bin' });
  });
});
