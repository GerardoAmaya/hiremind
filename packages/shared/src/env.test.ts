import { describe, expect, it } from 'vitest';
import {
  apiEnvSchema,
  EnvValidationError,
  parseEnv,
  resolveRunnerMode,
  voiceEnvSchema,
  webPublicEnvSchema,
  webServerEnvSchema,
} from './env.js';

const validApi = {
  DATABASE_URL: 'postgresql://hiremind:hiremind@localhost:5432/hiremind',
  REDIS_URL: 'redis://localhost:6379',
  CORS_ORIGINS: 'http://localhost:3000, https://hiremind.dev',
  JWT_SECRET: 'test-secret-with-at-least-32-characters!!',
  INTERNAL_API_SECRET: 'internal-secret-with-at-least-32-chars!!',
  WEB_BASE_URL: 'http://localhost:3000/',
  S3_ENDPOINT: 'http://localhost:9100',
  S3_BUCKET: 'hiremind-local',
  S3_ACCESS_KEY_ID: 'local',
  S3_SECRET_ACCESS_KEY: 'local-secret',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1026',
  EMAIL_FROM: 'HireMind <no-reply@hiremind.local>',
};

describe('F4 challenge engine env', () => {
  it('treats every GitHub and runner variable as optional', () => {
    const env = parseEnv(apiEnvSchema, { ...validApi, GITHUB_APP_ID: '', RUNNER_MODE: '' });
    expect(env.GITHUB_APP_ID).toBeUndefined();
    expect(env.RUNNER_MODE).toBeUndefined();
    expect(env.ORG_CHALLENGE_GENERATIONS_PER_DAY).toBe(5);
  });

  it('validates the hidden tests key, repos and the runner command', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    const env = parseEnv(apiEnvSchema, {
      ...validApi,
      HIDDEN_TESTS_KEY: key,
      GITHUB_RUNNER_REPO: 'hiremind-challenges/runner',
      RUNNER_LOCAL_COMMAND: 'apps/runner/dist/cli.js',
    });
    expect(env.HIDDEN_TESTS_KEY).toBe(key);
    for (const bad of [
      { HIDDEN_TESTS_KEY: Buffer.alloc(16).toString('base64') },
      { GITHUB_RUNNER_REPO: 'https://evil.example/repo' },
      { RUNNER_LOCAL_COMMAND: 'node -e "x"; rm -rf /' },
      { RUNNER_MODE: 'docker' },
    ]) {
      expect(() => parseEnv(apiEnvSchema, { ...validApi, ...bad })).toThrow(EnvValidationError);
    }
  });

  it('resolves the runner mode per environment', () => {
    expect(resolveRunnerMode({ NODE_ENV: 'test', RUNNER_MODE: undefined })).toBe('fake');
    expect(resolveRunnerMode({ NODE_ENV: 'development', RUNNER_MODE: undefined })).toBe('local');
    expect(resolveRunnerMode({ NODE_ENV: 'production', RUNNER_MODE: undefined })).toBe('github');
    expect(resolveRunnerMode({ NODE_ENV: 'production', RUNNER_MODE: 'fake' })).toBe('fake');
  });

  it('allows the fixture challenge source only outside production', () => {
    expect(parseEnv(apiEnvSchema, validApi).CHALLENGE_GEN_SOURCE).toBeUndefined();
    expect(
      parseEnv(apiEnvSchema, { ...validApi, CHALLENGE_GEN_SOURCE: 'fixture' }).CHALLENGE_GEN_SOURCE,
    ).toBe('fixture');
    expect(() =>
      parseEnv(apiEnvSchema, {
        ...validApi,
        NODE_ENV: 'production',
        CHALLENGE_GEN_SOURCE: 'fixture',
      }),
    ).toThrow(/CHALLENGE_GEN_SOURCE/);
    expect(() => parseEnv(apiEnvSchema, { ...validApi, CHALLENGE_GEN_SOURCE: 'other' })).toThrow(
      EnvValidationError,
    );
  });

  it('allows the fixture grading AI source only outside production (F5)', () => {
    expect(
      parseEnv(apiEnvSchema, { ...validApi, GRADING_AI_SOURCE: 'fixture' }).GRADING_AI_SOURCE,
    ).toBe('fixture');
    expect(() =>
      parseEnv(apiEnvSchema, { ...validApi, NODE_ENV: 'production', GRADING_AI_SOURCE: 'fixture' }),
    ).toThrow(/GRADING_AI_SOURCE/);
  });

  it('allows the fixture defense AI source only outside production (F6)', () => {
    expect(
      parseEnv(apiEnvSchema, { ...validApi, DEFENSE_AI_SOURCE: 'fixture' }).DEFENSE_AI_SOURCE,
    ).toBe('fixture');
    expect(parseEnv(apiEnvSchema, { ...validApi, DEFENSE_AI_SOURCE: '' }).DEFENSE_AI_SOURCE).toBe(
      undefined,
    );
    expect(() =>
      parseEnv(apiEnvSchema, { ...validApi, NODE_ENV: 'production', DEFENSE_AI_SOURCE: 'fixture' }),
    ).toThrow(/DEFENSE_AI_SOURCE/);
  });

  it('allows the fixture report AI source only outside production (F7)', () => {
    expect(
      parseEnv(apiEnvSchema, { ...validApi, REPORT_AI_SOURCE: 'fixture' }).REPORT_AI_SOURCE,
    ).toBe('fixture');
    expect(() =>
      parseEnv(apiEnvSchema, { ...validApi, NODE_ENV: 'production', REPORT_AI_SOURCE: 'fixture' }),
    ).toThrow(/REPORT_AI_SOURCE/);
  });

  it('allows the fixture technical AI source only outside production', () => {
    expect(
      parseEnv(apiEnvSchema, { ...validApi, TECHNICAL_AI_SOURCE: 'fixture' }).TECHNICAL_AI_SOURCE,
    ).toBe('fixture');
    expect(() =>
      parseEnv(apiEnvSchema, {
        ...validApi,
        NODE_ENV: 'production',
        TECHNICAL_AI_SOURCE: 'fixture',
      }),
    ).toThrow(/TECHNICAL_AI_SOURCE/);
  });

  it('allows the careers Turnstile bypass only outside production', () => {
    expect(parseEnv(apiEnvSchema, validApi).CAREERS_TURNSTILE_BYPASS).toBe(false);
    expect(
      parseEnv(apiEnvSchema, { ...validApi, CAREERS_TURNSTILE_BYPASS: 'true' })
        .CAREERS_TURNSTILE_BYPASS,
    ).toBe(true);
    expect(() =>
      parseEnv(apiEnvSchema, {
        ...validApi,
        NODE_ENV: 'production',
        CAREERS_TURNSTILE_BYPASS: 'true',
      }),
    ).toThrow(/CAREERS_TURNSTILE_BYPASS/);
  });
});

describe('parseEnv', () => {
  it('parses a valid api env and applies defaults', () => {
    const env = parseEnv(apiEnvSchema, validApi);
    expect(env.API_PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000', 'https://hiremind.dev']);
    expect(env.WEB_BASE_URL).toBe('http://localhost:3000');
    expect(env.S3_REGION).toBe('auto');
    expect(env.S3_FORCE_PATH_STYLE).toBe(false);
    expect(env.SMTP_SECURE).toBe(false);
    expect(env.AI_MONTHLY_BUDGET_USD).toBe(5);
    expect(env.AI_DAILY_CALLS_PER_ORG).toBe(50);
  });

  it('treats blank optional values as unset', () => {
    const env = parseEnv(apiEnvSchema, { ...validApi, SMTP_USER: '', ANTHROPIC_API_KEY: '' });
    expect(env.SMTP_USER).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('keeps Google sign-in optional and validates the client id shape', () => {
    const off = parseEnv(apiEnvSchema, {
      ...validApi,
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
    });
    expect(off.GOOGLE_CLIENT_ID).toBeUndefined();
    const on = parseEnv(apiEnvSchema, {
      ...validApi,
      GOOGLE_CLIENT_ID: '123-abc.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'GOCSPX-test-secret',
    });
    expect(on.GOOGLE_CLIENT_ID).toBe('123-abc.apps.googleusercontent.com');
    expect(() =>
      parseEnv(apiEnvSchema, { ...validApi, GOOGLE_CLIENT_ID: 'https://evil.example' }),
    ).toThrow(EnvValidationError);
  });

  it('parses boolean flags literally ("false" stays false)', () => {
    const env = parseEnv(apiEnvSchema, {
      ...validApi,
      S3_FORCE_PATH_STYLE: 'true',
      SMTP_SECURE: 'false',
    });
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.SMTP_SECURE).toBe(false);
    expect(() => parseEnv(apiEnvSchema, { ...validApi, SMTP_SECURE: 'yes' })).toThrow(
      EnvValidationError,
    );
  });

  it('caps TRUST_PROXY_HOPS at one hop (Cloud Run)', () => {
    expect(parseEnv(apiEnvSchema, validApi).TRUST_PROXY_HOPS).toBe(0);
    expect(parseEnv(apiEnvSchema, { ...validApi, TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
    expect(parseEnv(apiEnvSchema, { ...validApi, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS).toBe(1);
  });

  it('keeps EDGE_PROXY_SECRET optional outside production and requires it in production', () => {
    expect(parseEnv(apiEnvSchema, validApi).EDGE_PROXY_SECRET).toBeUndefined();
    expect(() => parseEnv(apiEnvSchema, { ...validApi, EDGE_PROXY_SECRET: 'too-short' })).toThrow(
      EnvValidationError,
    );
    expect(() => parseEnv(apiEnvSchema, { ...validApi, NODE_ENV: 'production' })).toThrow(
      EnvValidationError,
    );
    const prod = parseEnv(apiEnvSchema, {
      ...validApi,
      NODE_ENV: 'production',
      EDGE_PROXY_SECRET: 'edge-secret-with-at-least-32-characters!',
    });
    expect(prod.EDGE_PROXY_SECRET).toBe('edge-secret-with-at-least-32-characters!');
  });

  it('lists missing variables by name', () => {
    expect(() => parseEnv(apiEnvSchema, {})).toThrow(EnvValidationError);
    try {
      parseEnv(apiEnvSchema, {});
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('JWT_SECRET');
      // REDIS_URL es opcional hasta F3.
      expect(message).not.toContain('REDIS_URL');
    }
  });

  it('never leaks secret values in the error message', () => {
    const secret = 'short-secret';
    try {
      parseEnv(voiceEnvSchema, { CORS_ORIGINS: 'http://localhost:3000', GEMINI_API_KEY: secret });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain('GEMINI_API_KEY');
      expect((error as Error).message).not.toContain(secret);
    }
  });

  it('rejects non-http CORS origins', () => {
    expect(() =>
      parseEnv(apiEnvSchema, { ...validApi, CORS_ORIGINS: 'javascript:alert(1)' }),
    ).toThrow(EnvValidationError);
  });

  it('rejects a short JWT secret without echoing it', () => {
    try {
      parseEnv(apiEnvSchema, { ...validApi, JWT_SECRET: 'too-short-secret' });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain('JWT_SECRET');
      expect((error as Error).message).not.toContain('too-short-secret');
    }
  });

  it('rejects a non-postgres database url', () => {
    expect(() =>
      parseEnv(apiEnvSchema, { ...validApi, DATABASE_URL: 'mysql://localhost/db' }),
    ).toThrow(EnvValidationError);
  });
});

describe('webPublicEnvSchema', () => {
  const base = {
    NEXT_PUBLIC_API_URL: 'http://localhost:4000',
    NEXT_PUBLIC_VOICE_WS_URL: 'ws://localhost:4001',
  };

  it('accepts a same-origin avatar path and rejects external URLs', () => {
    expect(
      parseEnv(webPublicEnvSchema, { ...base, NEXT_PUBLIC_AVATAR_URL: '/avatars/lucia.glb' })
        .NEXT_PUBLIC_AVATAR_URL,
    ).toBe('/avatars/lucia.glb');
    expect(() =>
      parseEnv(webPublicEnvSchema, {
        ...base,
        NEXT_PUBLIC_AVATAR_URL: 'https://evil.example/x.glb',
      }),
    ).toThrow(EnvValidationError);
  });
});

describe('webServerEnvSchema', () => {
  it('accepts an http(s) API origin and strips trailing slashes', () => {
    expect(parseEnv(webServerEnvSchema, { API_URL: 'http://localhost:4000/' }).API_URL).toBe(
      'http://localhost:4000',
    );
  });

  it('accepts an optional edge proxy secret of at least 32 chars', () => {
    const api = { API_URL: 'http://localhost:4000' };
    expect(parseEnv(webServerEnvSchema, api).EDGE_PROXY_SECRET).toBeUndefined();
    expect(() => parseEnv(webServerEnvSchema, { ...api, EDGE_PROXY_SECRET: 'short' })).toThrow(
      EnvValidationError,
    );
  });

  it('rejects a missing or non-http API origin', () => {
    expect(() => parseEnv(webServerEnvSchema, {})).toThrow(EnvValidationError);
    expect(() => parseEnv(webServerEnvSchema, { API_URL: 'file:///etc/passwd' })).toThrow(
      EnvValidationError,
    );
  });
});
