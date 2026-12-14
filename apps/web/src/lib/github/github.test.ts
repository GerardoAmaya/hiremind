import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hiremindConfigSchema, ORG_REPO_RUNTIMES, parseOwnStoriesMarkdown } from '@hiremind/shared';
import { connectionResponse, templateList, validationFail } from '@/test/github-fixtures';
import {
  EXAMPLE_CONFIGS,
  issuePath,
  OWN_STORIES_FILE_YML,
  OWN_STORIES_INLINE_YML,
  OWN_STORIES_MARKDOWN,
  OWN_TESTS_EXAMPLE,
  OWN_TESTS_EXAMPLE_PATH,
  OWN_TESTS_YML,
  parseSetupResult,
  shortSha,
  stripSetupQuery,
  toYaml,
  githubRepoUrl,
  usableTemplates,
} from './github';

describe('parseSetupResult', () => {
  it('reads the contract query (?result=)', () => {
    expect(parseSetupResult({ result: 'connected' })).toEqual({ kind: 'connected' });
    expect(parseSetupResult({ result: 'already_bound' })).toEqual({
      kind: 'error',
      reason: 'already_bound',
    });
    expect(parseSetupResult({ result: 'cancelled' })).toEqual({
      kind: 'error',
      reason: 'cancelled',
    });
  });

  it('tolerates the ?github=…&reason=… form and its aliases', () => {
    expect(parseSetupResult({ github: 'connected' })).toEqual({ kind: 'connected' });
    expect(parseSetupResult({ github: 'error', reason: 'state_invalid' })).toEqual({
      kind: 'error',
      reason: 'invalid_state',
    });
    expect(parseSetupResult({ github: 'error', reason: 'installation_not_owned' })).toEqual({
      kind: 'error',
      reason: 'not_authorized',
    });
    expect(parseSetupResult({ github: 'error', reason: 'installation_taken' })).toEqual({
      kind: 'error',
      reason: 'already_bound',
    });
    expect(parseSetupResult({ github: 'error', reason: 'disabled' })).toEqual({
      kind: 'error',
      reason: 'unavailable',
    });
  });

  it('maps anything unexpected to a fixed unknown error and ignores absent flags', () => {
    expect(parseSetupResult({})).toBeNull();
    expect(parseSetupResult({ result: '<script>' })).toEqual({ kind: 'error', reason: 'unknown' });
    expect(parseSetupResult({ github: 'error', reason: 'x'.repeat(500) })).toEqual({
      kind: 'error',
      reason: 'unknown',
    });
    expect(parseSetupResult({ github: 'error' })).toEqual({ kind: 'error', reason: 'unknown' });
    expect(parseSetupResult({ result: ['connected', 'x'] })).toEqual({ kind: 'connected' });
  });
});

describe('stripSetupQuery', () => {
  it('removes only the callback params', () => {
    expect(stripSetupQuery('/app/settings/github?result=connected')).toBe('/app/settings/github');
    expect(stripSetupQuery('/app/settings/github?github=error&reason=x&tab=a#top')).toBe(
      '/app/settings/github?tab=a#top',
    );
  });
});

describe('usableTemplates', () => {
  it('offers only valid imported templates of an enabled, ACTIVE organization connection', () => {
    const ok = connectionResponse();
    const templates = templateList();
    expect(usableTemplates(ok, templates)).toEqual([
      {
        templateId: templates.items[0]?.id,
        repoFullName: 'acme/orders-api',
        commitSha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
        runtime: 'node22',
        level: 'ai',
        storyCount: null,
      },
    ]);
    expect(usableTemplates(null, templates)).toEqual([]);
    expect(usableTemplates({ ...ok, enabled: false }, templates)).toEqual([]);
    expect(usableTemplates(connectionResponse({ status: 'SUSPENDED' }), templates)).toEqual([]);
    expect(usableTemplates(connectionResponse({ accountType: 'User' }), templates)).toEqual([]);
    expect(usableTemplates(ok, templateList(validationFail()))).toEqual([]);
    expect(usableTemplates(ok, null)).toEqual([]);
  });

  it('builds the GitHub URL only from a validated owner/name', () => {
    expect(githubRepoUrl('acme/orders-api')).toBe('https://github.com/acme/orders-api');
    expect(githubRepoUrl('https://evil.example/x')).toBeNull();
    expect(githubRepoUrl('a/b/../c')).toBeNull();
  });
});

describe('hiremind.yml helpers', () => {
  it('ships one valid example per supported runtime', () => {
    for (const runtime of ORG_REPO_RUNTIMES) {
      const example = EXAMPLE_CONFIGS[runtime];
      expect(hiremindConfigSchema.parse(example).runtime).toBe(runtime);
      expect(toYaml(example).split('\n')[0]).toBe('version: 1');
    }
    expect(toYaml({ ...EXAMPLE_CONFIGS.node22, workdir: 'services/api' })).toContain(
      'workdir: services/api',
    );
  });

  it('keeps the own-challenge examples identical to examples/own-challenge (validated by the API tests)', () => {
    const dir = new URL('../../../../../examples/own-challenge/', import.meta.url);
    expect(OWN_STORIES_FILE_YML).toBe(readFileSync(new URL('hiremind.yml', dir), 'utf8'));
    expect(OWN_STORIES_INLINE_YML).toBe(readFileSync(new URL('hiremind.inline.yml', dir), 'utf8'));
    expect(OWN_STORIES_MARKDOWN).toBe(readFileSync(new URL('historias.md', dir), 'utf8'));
    expect(OWN_TESTS_YML).toBe(readFileSync(new URL('hiremind.tests.yml', dir), 'utf8'));
    expect(OWN_TESTS_EXAMPLE).toBe(readFileSync(new URL(OWN_TESTS_EXAMPLE_PATH, dir), 'utf8'));
    const parsed = parseOwnStoriesMarkdown(OWN_STORIES_MARKDOWN);
    expect(parsed.ok && parsed.stories.length).toBe(2);
  });

  it('formats issue paths and the short sha', () => {
    expect(issuePath([])).toBeNull();
    expect(issuePath(['port'])).toBe('port');
    expect(issuePath(['services', 0, 'port'])).toBe('services[0].port');
    expect(shortSha('a1b2c3d4e5f60718293a4b5c6d7e8f9012345678')).toBe('a1b2c3d');
  });
});
