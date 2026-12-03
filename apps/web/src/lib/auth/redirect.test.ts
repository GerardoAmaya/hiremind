import { describe, expect, it } from 'vitest';
import { isProtectedPath, loginRedirectFor, safeNextPath } from './redirect';

describe('safeNextPath', () => {
  it('keeps same-origin relative paths with query and hash', () => {
    expect(safeNextPath('/app')).toBe('/app');
    expect(safeNextPath('/app/jobs?tab=open#top')).toBe('/app/jobs?tab=open#top');
  });

  it.each([
    null,
    undefined,
    '',
    'app',
    'https://evil.example/app',
    '//evil.example',
    '/\\evil.example',
    '/\tevil',
    '\\\\evil.example',
    'javascript:alert(1)',
    '/app\u0000',
    `/${'a'.repeat(3000)}`,
  ])('falls back to /app for unsafe value %j', (value) => {
    expect(safeNextPath(value)).toBe('/app');
  });

  it('normalizes dot segments without leaving the site', () => {
    expect(safeNextPath('/app/../login')).toBe('/login');
  });
});

describe('isProtectedPath', () => {
  it('matches /app and its children only', () => {
    expect(isProtectedPath('/app')).toBe(true);
    expect(isProtectedPath('/app/settings')).toBe(true);
    expect(isProtectedPath('/apply')).toBe(false);
    expect(isProtectedPath('/login')).toBe(false);
  });
});

describe('loginRedirectFor', () => {
  const none = () => false;

  it('redirects /app without session cookies to login with an encoded next', () => {
    expect(loginRedirectFor('/app/team', '?q=1', none)).toBe('/login?next=%2Fapp%2Fteam%3Fq%3D1');
  });

  it('lets the request through with either session cookie', () => {
    expect(loginRedirectFor('/app', '', (n) => n === 'hm_at')).toBeNull();
    expect(loginRedirectFor('/app', '', (n) => n === 'hm_rt')).toBeNull();
  });

  it('ignores public routes', () => {
    expect(loginRedirectFor('/login', '', none)).toBeNull();
    expect(loginRedirectFor('/invite/abc', '', none)).toBeNull();
  });
});
