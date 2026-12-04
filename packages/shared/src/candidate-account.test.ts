import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  candidateMagicLinkRequestSchema,
  candidateProfileInputSchema,
  parseCandidateAuthErrorCode,
  sanitizeCandidateReturnTo,
} from './candidate-account.js';

const base = {
  name: 'Ana Aspirante',
  phone: '',
  location: '',
  headline: '',
  summary: '',
  links: [],
  languages: [],
  locale: 'es',
};

describe('candidate account contract', () => {
  it('only accepts candidate or careers return paths', () => {
    expect(sanitizeCandidateReturnTo('/careers/acme/123')).toBe('/careers/acme/123');
    expect(sanitizeCandidateReturnTo('/candidate/applications')).toBe('/candidate/applications');
    for (const bad of [
      '/app',
      '/app/jobs',
      'https://evil.com',
      '//evil.com',
      '/careers//evil.com',
      '/careers/../app',
      '/candidate\\x',
      'javascript:alert(1)',
      '/careersx',
      '',
      42,
    ]) {
      expect(sanitizeCandidateReturnTo(bad)).toBeNull();
    }
  });

  it('turns empty optional fields into null and rejects unknown keys', () => {
    expect(candidateProfileInputSchema.parse(base)).toMatchObject({
      phone: null,
      location: null,
      headline: null,
      summary: null,
    });
    expect(candidateProfileInputSchema.safeParse({ ...base, email: 'x@y.z' }).success).toBe(false);
  });

  it('accepts only http(s) links with a domain and a sane phone', () => {
    const ok = { ...base, links: ['https://github.com/ana'], phone: '+503 7000-0000' };
    expect(candidateProfileInputSchema.safeParse(ok).success).toBe(true);
    for (const link of [
      'javascript:alert(1)',
      'http://localhost:3000',
      'ftp://x.dev',
      'https://',
    ]) {
      expect(candidateProfileInputSchema.safeParse({ ...base, links: [link] }).success, link).toBe(
        false,
      );
    }
    expect(candidateProfileInputSchema.safeParse({ ...base, phone: 'abc' }).success).toBe(false);
    expect(candidateProfileInputSchema.safeParse({ ...base, name: 'Ana\u0000' }).success).toBe(
      false,
    );
  });

  it('requires the current consent for magic links', () => {
    const ok = {
      email: ' Ana@Example.test ',
      consent: true,
      consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
    };
    expect(candidateMagicLinkRequestSchema.parse(ok).email).toBe('ana@example.test');
    expect(candidateMagicLinkRequestSchema.safeParse({ ...ok, consent: false }).success).toBe(
      false,
    );
    expect(candidateMagicLinkRequestSchema.safeParse({ ...ok, consentVersion: 'v0' }).success).toBe(
      false,
    );
  });

  it('parses only known error codes', () => {
    expect(parseCandidateAuthErrorCode('consent_required')).toBe('consent_required');
    expect(parseCandidateAuthErrorCode('<script>')).toBeNull();
  });
});
