import { describe, expect, it } from 'vitest';
import type { PublicJobDetail } from '@hiremind/shared';
import { parseInboxFilters, safeExternalLink } from '@/features/careers/applications-inbox';
import { PROCESS_STEPS } from '@/features/careers/hiring-process';
import { parseManifestFilters } from './filters';
import { parseHashToken } from './hash-token';
import { jobPostingJsonLd } from './json-ld';
import { applyForm, outcomeFor } from './upload';

const JOB = '00000000-0000-4000-8000-000000000001';

const detail = (overrides: Partial<PublicJobDetail['job']> = {}): PublicJobDetail => ({
  organization: { name: 'Acme', slug: 'acme-1a2b3c' },
  job: {
    id: JOB,
    title: 'Backend engineer',
    category: 'ENGINEERING',
    level: 'MID',
    language: 'es',
    stack: ['NestJS', 'Postgres'],
    postedAt: '2026-12-01T10:00:00.000Z',
    description: 'Build APIs.',
    process: 'CHALLENGE',
    ...overrides,
  },
  consentVersion: 'careers-2026-12',
});

describe('parseManifestFilters', () => {
  it('keeps whitelisted values and drops the rest', () => {
    expect(parseManifestFilters({ category: 'QA', level: 'SENIOR' })).toEqual({
      category: 'QA',
      level: 'SENIOR',
    });
    expect(parseManifestFilters({ category: '<script>', level: ['MID', 'JUNIOR'] })).toEqual({
      category: null,
      level: 'MID',
    });
    expect(parseManifestFilters({})).toEqual({ category: null, level: null });
  });
});

describe('parseInboxFilters', () => {
  it('accepts only a uuid job and a known inbox status', () => {
    expect(parseInboxFilters(new URLSearchParams(`jobId=${JOB}&status=NEW`))).toEqual({
      jobId: JOB,
      status: 'NEW',
    });
    // PENDING_CONFIRMATION no existe para la empresa.
    expect(
      parseInboxFilters(new URLSearchParams('jobId=../../x&status=PENDING_CONFIRMATION')),
    ).toEqual({ jobId: null, status: null });
  });
});

describe('safeExternalLink', () => {
  it('renders only http(s) links as anchors', () => {
    expect(safeExternalLink('https://github.com/ana')).toBe('https://github.com/ana');
    expect(safeExternalLink('javascript:alert(1)')).toBeNull();
    expect(safeExternalLink('data:text/html,hi')).toBeNull();
    expect(safeExternalLink('not a url')).toBeNull();
  });
});

describe('parseHashToken', () => {
  it('reads a well-formed token from the fragment', () => {
    const token = 'a'.repeat(43);
    expect(parseHashToken(`#${token}`)).toBe(token);
    expect(parseHashToken(token)).toBe(token);
  });

  it('rejects short, empty or malformed fragments', () => {
    expect(parseHashToken('')).toBeNull();
    expect(parseHashToken('#short')).toBeNull();
    expect(parseHashToken(`#${'a'.repeat(40)}<x>`)).toBeNull();
  });
});

describe('jobPostingJsonLd', () => {
  it('describes the public job with absolute URLs and no internal data', () => {
    const json = JSON.parse(
      jobPostingJsonLd(detail(), { SITE_URL: 'https://hiremind.test' }),
    ) as Record<string, unknown>;
    expect(json).toMatchObject({
      '@type': 'JobPosting',
      title: 'Backend engineer',
      datePosted: '2026-12-01T10:00:00.000Z',
      url: `https://hiremind.test/careers/acme-1a2b3c/${JOB}`,
      hiringOrganization: { name: 'Acme' },
      skills: 'NestJS, Postgres',
    });
    expect(Object.keys(json)).not.toContain('process');
  });

  it('escapes markup so a description can never close the script tag', () => {
    const out = jobPostingJsonLd(
      detail({ description: '</script><script>alert(1)</script> & more' }),
      { SITE_URL: 'https://hiremind.test' },
    );
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
    expect(out).not.toContain('&');
    expect((JSON.parse(out) as { description: string }).description).toBe(
      '</script><script>alert(1)</script> & more',
    );
  });
});

describe('upload outcome', () => {
  it('maps API responses to what the form explains', () => {
    expect(outcomeFor(202, { status: 'received' })).toEqual({ ok: true });
    expect(outcomeFor(202, { status: 'other' })).toEqual({ ok: false, reason: 'network' });
    expect(outcomeFor(400, { error: 'captcha_failed' })).toEqual({ ok: false, reason: 'captcha' });
    expect(outcomeFor(400, { error: 'validation_failed' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(outcomeFor(413, null)).toEqual({ ok: false, reason: 'too_large' });
    expect(outcomeFor(415, null)).toEqual({ ok: false, reason: 'file' });
    expect(outcomeFor(404, null)).toEqual({ ok: false, reason: 'gone' });
    expect(outcomeFor(429, null)).toEqual({ ok: false, reason: 'rate' });
    expect(outcomeFor(500, null)).toEqual({ ok: false, reason: 'network' });
  });

  it('sends only the whitelisted multipart fields, trimmed, and skips empty optionals', () => {
    const cv = new File(['%PDF-1.7'], 'cv.pdf', { type: 'application/pdf' });
    const form = applyForm({
      name: '  Ana  ',
      email: ' ana@example.com ',
      links: '   ',
      motivation: '',
      consentVersion: 'careers-2026-12',
      locale: 'es',
      cv,
    });
    expect([...form.keys()].sort()).toEqual(
      ['consent', 'consentVersion', 'cv', 'email', 'locale', 'name'].sort(),
    );
    expect(form.get('name')).toBe('Ana');
    expect(form.get('consent')).toBe('true');
  });
});

describe('hiring process', () => {
  it('explains the right steps for each evaluation mode', () => {
    expect(PROCESS_STEPS.CHALLENGE).toEqual([
      'apply',
      'behavioral',
      'challenge',
      'defense',
      'decision',
    ]);
    expect(PROCESS_STEPS.TECHNICAL_INTERVIEW).toEqual([
      'apply',
      'behavioral',
      'technical',
      'decision',
    ]);
  });
});
