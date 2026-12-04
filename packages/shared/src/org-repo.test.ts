import { describe, expect, it } from 'vitest';
import {
  apiEnvSchema,
  challengeGenerateRequestSchema,
  challengeTemplateSourceSchema,
  hiremindConfigSchema,
  isInsideRepoDir,
  isOrgRepoConnectEnabled,
  ownChallengeLevel,
  ownTestTag,
  orgRepoFilePathSchema,
  repoValidationResultSchema,
  runnerRequestSchema,
} from './index.js';

const config = {
  version: 1,
  runtime: 'node22',
  install: 'npm ci',
  start: 'npm start',
  port: 3000,
  health: '/health',
};
const SHA = 'a'.repeat(40);
const UUID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

describe('hiremindConfigSchema', () => {
  it('accepts a minimal config and an optional workdir', () => {
    expect(hiremindConfigSchema.parse(config)).toEqual(config);
    expect(hiremindConfigSchema.parse({ ...config, workdir: 'services/api' }).workdir).toBe(
      'services/api',
    );
  });

  it('rejects unknown keys (whitelist)', () => {
    expect(hiremindConfigSchema.safeParse({ ...config, env: { A: 'b' } }).success).toBe(false);
  });

  it.each([
    ['multi-line install', { install: 'npm ci\ncurl evil' }],
    ['NUL in start', { start: 'npm start\0' }],
    ['blank install', { install: '   ' }],
    ['very long start', { start: 'x'.repeat(501) }],
    ['privileged port', { port: 80 }],
    ['port too high', { port: 70000 }],
    ['non-integer port', { port: 3000.5 }],
    ['health with scheme', { health: 'http://evil.test/health' }],
    ['protocol-relative health', { health: '//evil.test/health' }],
    ['health traversal', { health: '/../etc/passwd' }],
    ['relative health', { health: 'health' }],
    ['absolute workdir', { workdir: '/etc' }],
    ['workdir traversal', { workdir: 'a/../../b' }],
    ['unsupported runtime', { runtime: 'ruby3' }],
    ['version 2', { version: 2 }],
  ])('rejects %s', (_name, patch) => {
    expect(hiremindConfigSchema.safeParse({ ...config, ...patch }).success).toBe(false);
  });

  it('accepts a health path with a simple query', () => {
    expect(hiremindConfigSchema.safeParse({ ...config, health: '/health?ready=1' }).success).toBe(
      true,
    );
  });
});

describe('own hidden tests (level 2)', () => {
  const level2 = {
    ...config,
    stories: 'docs/stories.md',
    hidden_tests: 'hiremind-tests',
    test: 'npm test',
  };

  it('accepts hidden_tests + test with stories and reports the level', () => {
    const parsed = hiremindConfigSchema.safeParse(level2);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(ownChallengeLevel(parsed.data)).toBe('own_tests');
    expect(ownChallengeLevel({ stories: 'docs/stories.md' })).toBe('own_stories');
    expect(ownChallengeLevel({})).toBe('ai');
  });

  it('rejects incomplete or unsafe combinations', () => {
    const bad: Record<string, unknown>[] = [
      { ...level2, test: undefined },
      { ...level2, hidden_tests: undefined },
      { ...level2, stories: undefined },
      { ...level2, hidden_tests: '.' },
      { ...level2, hidden_tests: '../outside' },
      { ...level2, hidden_tests: '/abs' },
      { ...level2, hidden_tests: '.github/tests' },
      { ...level2, hidden_tests: '.git' },
      { ...level2, hidden_tests: 'services', workdir: 'services/api' },
      { ...level2, hidden_tests: 'docs' },
      { ...level2, test: 'npm test\nrm -rf /' },
    ];
    for (const value of bad) {
      expect(hiremindConfigSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });

  it('isInsideRepoDir ignores case and never matches a sibling prefix', () => {
    expect(isInsideRepoDir('HIREMIND-TESTS/a.js', 'hiremind-tests')).toBe(true);
    expect(isInsideRepoDir('hiremind-tests', 'hiremind-tests')).toBe(true);
    expect(isInsideRepoDir('hiremind-tests-public/a.js', 'hiremind-tests')).toBe(false);
  });

  it('ownTestTag reads the usual naming styles', () => {
    expect(ownTestTag('HU-1 AC-2 returns 404')).toEqual({ storyKey: 'HU-1', criterionKey: 'AC-2' });
    expect(ownTestTag('[HU-3][AC-10] x')).toEqual({ storyKey: 'HU-3', criterionKey: 'AC-10' });
    expect(ownTestTag('test_hu_2_ac_01_rejects')).toEqual({
      storyKey: 'HU-2',
      criterionKey: 'AC-1',
    });
    expect(ownTestTag('com.acme.HU4AC3Test')).toEqual({ storyKey: 'HU-4', criterionKey: 'AC-3' });
    expect(ownTestTag('CHU-1 AC-1')).toBeNull();
    expect(ownTestTag('HU-6 AC-1')).toBeNull();
    expect(ownTestTag('HU-12 AC-1')).toBeNull();
    expect(ownTestTag('no tag here')).toBeNull();
  });
});

describe('challengeTemplateSourceSchema', () => {
  it('keeps parsing existing builtin rows', () => {
    expect(challengeTemplateSourceSchema.parse({ kind: 'builtin', key: 'API' })).toEqual({
      kind: 'builtin',
      key: 'API',
    });
  });

  it('accepts an org_repo source pinned to a commit', () => {
    const source = {
      kind: 'org_repo',
      connectionId: UUID,
      repoFullName: 'acme/orders-api',
      repoId: 42,
      commitSha: SHA,
      runtime: 'node22',
      config,
    };
    expect(challengeTemplateSourceSchema.parse(source)).toEqual(source);
    expect(challengeTemplateSourceSchema.safeParse({ ...source, commitSha: 'main' }).success).toBe(
      false,
    );
  });
});

describe('orgRepoFilePathSchema', () => {
  it.each(['src/routes/orders.ts', 'app/main.py', 'pom.xml', '.env.example'])('accepts %s', (p) => {
    expect(orgRepoFilePathSchema.safeParse(p).success).toBe(true);
  });
  it.each([
    '/etc/passwd',
    '../outside.ts',
    'src/../../x',
    'src//double.ts',
    '.git/config',
    '.github/workflows/x.yml',
    'hiremind.yml',
    'HIREMIND.YML',
    'src/with space.ts',
  ])('rejects %s', (p) => {
    expect(orgRepoFilePathSchema.safeParse(p).success).toBe(false);
  });
});

describe('runner request (F4.6)', () => {
  const base = {
    runId: UUID,
    challengeId: UUID,
    purpose: 'VALIDATE_REFERENCE',
    template: 'API',
    workspace: { kind: 'bundle', url: 'https://r2.test/ref' },
    hiddenTestsUrl: 'https://r2.test/tests',
    callbackUrl: 'https://api.test/cb',
  } as const;

  it('keeps builtin payloads valid', () => {
    expect(runnerRequestSchema.strict().safeParse(base).success).toBe(true);
  });

  it('accepts an org_repo payload with the source to fetch', () => {
    const req = {
      ...base,
      orgRepo: {
        runtime: 'python3.12',
        config: { ...config, runtime: 'python3.12' },
        source: { installationId: 123456, repoFullName: 'acme/orders-api', commitSha: SHA },
      },
    };
    expect(runnerRequestSchema.strict().safeParse(req).success).toBe(true);
  });

  it('accepts a repo workspace that lives in a company installation', () => {
    const req = {
      ...base,
      purpose: 'GRADE',
      workspace: { kind: 'repo', fullName: 'acme/ch-x', sha: SHA, installationId: 99 },
    };
    expect(runnerRequestSchema.strict().safeParse(req).success).toBe(true);
  });
});

describe('API bodies and results', () => {
  it('defaults the generate body to builtin', () => {
    expect(challengeGenerateRequestSchema.parse({})).toEqual({ source: { kind: 'builtin' } });
    expect(challengeGenerateRequestSchema.parse({ source: { kind: 'org_repo' } }).source.kind).toBe(
      'org_repo',
    );
    expect(
      challengeGenerateRequestSchema.safeParse({ source: { kind: 'org_repo', repo: 'x/y' } })
        .success,
    ).toBe(false);
  });

  it('types validation issues', () => {
    const result = {
      ok: false,
      commitSha: SHA,
      issues: [
        { code: 'invalid_config', issues: [{ path: ['port'], message: 'Too small' }] },
        { code: 'too_many_files', files: 4000, maxFiles: 3000 },
      ],
      checkedAt: new Date().toISOString(),
    };
    expect(repoValidationResultSchema.safeParse(result).success).toBe(true);
  });
});

describe('env (F4.6)', () => {
  const env = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    CORS_ORIGINS: 'http://localhost:3000',
    JWT_SECRET: 'x'.repeat(32),
    WEB_BASE_URL: 'http://localhost:3000',
    S3_ENDPOINT: 'http://localhost:8333',
    S3_BUCKET: 'hiremind',
    S3_ACCESS_KEY_ID: 'a',
    S3_SECRET_ACCESS_KEY: 'b',
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1025',
    EMAIL_FROM: 'HireMind <no-reply@hiremind.test>',
    INTERNAL_API_SECRET: 'y'.repeat(32),
  };

  it('is disabled without the three variables and enabled with them', () => {
    expect(isOrgRepoConnectEnabled(apiEnvSchema.parse(env))).toBe(false);
    const full = apiEnvSchema.parse({
      ...env,
      GITHUB_APP_SLUG: 'hiremind-ai',
      GITHUB_APP_CLIENT_ID: 'Iv23liExample01',
      GITHUB_APP_CLIENT_SECRET: 'z'.repeat(40),
    });
    expect(isOrgRepoConnectEnabled(full)).toBe(true);
  });

  it('rejects an invalid slug', () => {
    expect(apiEnvSchema.safeParse({ ...env, GITHUB_APP_SLUG: 'Bad Slug' }).success).toBe(false);
  });
});
