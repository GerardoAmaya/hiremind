import { describe, expect, it } from 'vitest';
import { AUTH_COOKIES, GOOGLE_COOKIES } from './auth.js';
import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED,
  CANDIDATE_INTERVIEW_PATH,
  candidateAccountApplySchema,
  candidateAccountProfileSchema,
  candidateApplicationSchema,
  candidateInterviewSessionSchema,
  candidateProfileProposalSchema,
  chooseCvLanguage,
  cvLanguagesOf,
  candidateMagicLinkRequestSchema,
  candidateMagicLinkVerifySchema,
  candidateProfileInputSchema,
  maskEmail,
  parseCandidateAuthErrorCode,
} from './candidate-account.js';
import { CANDIDATE_ACCOUNT_COOKIES, sanitizeCandidateReturnTo } from './candidate-constants.js';
import { CANDIDATE_SESSION_COOKIE } from './hiring.js';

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

  it('accepts magic links with the current consent or without the box (returning accounts)', () => {
    const ok = {
      email: ' Ana@Example.test ',
      consent: true,
      consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
    };
    expect(candidateMagicLinkRequestSchema.parse(ok).email).toBe('ana@example.test');
    expect(candidateMagicLinkRequestSchema.safeParse({ email: 'ana@example.test' }).success).toBe(
      true,
    );
    expect(candidateMagicLinkRequestSchema.safeParse({ ...ok, consent: false }).success).toBe(
      false,
    );
    expect(candidateMagicLinkRequestSchema.safeParse({ ...ok, consentVersion: 'v0' }).success).toBe(
      false,
    );
    // La casilla y la versión van juntas.
    expect(
      candidateMagicLinkRequestSchema.safeParse({ email: 'ana@example.test', consent: true })
        .success,
    ).toBe(false);
    expect(
      candidateMagicLinkRequestSchema.safeParse({
        email: 'ana@example.test',
        consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
      }).success,
    ).toBe(false);
    const token = 'a'.repeat(43);
    expect(candidateMagicLinkVerifySchema.safeParse({ token }).success).toBe(true);
    expect(candidateMagicLinkVerifySchema.safeParse({ token, consent: true }).success).toBe(false);
    expect(candidateMagicLinkVerifySchema.safeParse({ token, extra: 1 }).success).toBe(false);
  });

  it('accepts every accepted notice version (two-step rollout) and rejects unknown ones', () => {
    // La que la web envía siempre está entre las aceptadas.
    expect(CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED).toContain(
      CANDIDATE_ACCOUNT_CONSENT_VERSION,
    );
    expect(CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED).toEqual([
      'candidate-account-2026-12',
      'candidate-account-2026-12b',
    ]);
    // Paso 2 del despliegue: la web ya envía la más nueva; la anterior queda para clientes viejos.
    expect(CANDIDATE_ACCOUNT_CONSENT_VERSION).toBe('candidate-account-2026-12b');
    const token = 'a'.repeat(43);
    for (const consentVersion of CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED) {
      const request = candidateMagicLinkRequestSchema.safeParse({
        email: 'ana@example.test',
        consent: true,
        consentVersion,
      });
      expect(request.success && request.data.consentVersion).toBe(consentVersion);
      const verify = candidateMagicLinkVerifySchema.safeParse({
        token,
        consent: true,
        consentVersion,
      });
      expect(verify.success && verify.data.consentVersion).toBe(consentVersion);
    }
    for (const consentVersion of [
      'candidate-account-2026-11',
      'candidate-account-2026-12c',
      'CANDIDATE-ACCOUNT-2026-12',
      ' candidate-account-2026-12',
      'careers-2026-12',
      '',
    ]) {
      expect(
        candidateMagicLinkRequestSchema.safeParse({
          email: 'ana@example.test',
          consent: true,
          consentVersion,
        }).success,
      ).toBe(false);
      expect(
        candidateMagicLinkVerifySchema.safeParse({ token, consent: true, consentVersion }).success,
      ).toBe(false);
    }
  });

  it('masks the email of a magic link preview', () => {
    expect(maskEmail('ana.perez@example.com')).toBe('a***@e***.com');
    expect(maskEmail('j@mail.co.uk')).toBe('j***@m***.uk');
    expect(maskEmail('broken')).toBe('***');
    expect(maskEmail('ana.perez@example.com')).not.toContain('perez');
  });

  it('never reuses a cookie name of another auth realm', () => {
    const others = [
      ...Object.values(AUTH_COOKIES),
      ...Object.values(GOOGLE_COOKIES),
      CANDIDATE_SESSION_COOKIE,
    ];
    const own = Object.values(CANDIDATE_ACCOUNT_COOKIES);
    expect(new Set(own).size).toBe(own.length);
    for (const name of own) expect(others, name).not.toContain(name);
  });

  it('describes the interview of an application without any link token', () => {
    const base = {
      id: '0190f5a8-7b3c-7d4e-8f00-000000000001',
      status: 'INVITED',
      jobTitle: 'Backend',
      organizationName: 'Org',
      organizationSlug: 'org-slug',
      jobId: '0190f5a8-7b3c-7d4e-8f00-000000000002',
      submittedAt: '2026-12-04T10:00:00.000Z',
    };
    for (const interview of [
      'available',
      'in_review',
      'completed',
      'expired',
      'ended',
      'closed',
      null,
    ]) {
      expect(candidateApplicationSchema.safeParse({ ...base, interview }).success).toBe(true);
    }
    expect(candidateApplicationSchema.safeParse({ ...base, interview: 'token' }).success).toBe(
      false,
    );
    expect(candidateInterviewSessionSchema.parse({ status: 'ready', url: '/i' }).url).toBe(
      CANDIDATE_INTERVIEW_PATH,
    );
    // Solo la ruta propia del área de entrevista: nunca una URL externa ni con token.
    expect(
      candidateInterviewSessionSchema.safeParse({ status: 'ready', url: 'https://evil.test/i' })
        .success,
    ).toBe(false);
    expect(
      candidateInterviewSessionSchema.safeParse({ status: 'ready', url: '/i/abc' }).success,
    ).toBe(false);
  });

  it('parses only known error codes', () => {
    expect(parseCandidateAuthErrorCode('consent_required')).toBe('consent_required');
    expect(parseCandidateAuthErrorCode('<script>')).toBeNull();
  });

  it('chooses the CV of the job language, falls back to the other and honours an explicit pick', () => {
    expect(chooseCvLanguage(['es', 'en'], 'en')).toBe('en');
    expect(chooseCvLanguage(['es', 'en'], 'es')).toBe('es');
    expect(chooseCvLanguage(['es'], 'en')).toBe('es');
    expect(chooseCvLanguage(['en'], 'es')).toBe('en');
    expect(chooseCvLanguage([], 'es')).toBeNull();
    expect(chooseCvLanguage(['es', 'en'], 'en', 'es')).toBe('es');
    // Un CV pedido que no existe nunca cae en el otro: la API responde 400.
    expect(chooseCvLanguage(['es'], 'es', 'en')).toBeNull();
    expect(cvLanguagesOf({ en: { sizeBytes: 1, uploadedAt: '2026-12-01T00:00:00.000Z' } })).toEqual(
      ['en'],
    );
  });

  it('whitelists the CV language of a one-click apply', () => {
    const apply = { consent: true, consentVersion: 'careers-2026-12', locale: 'es' };
    expect(candidateAccountApplySchema.parse({ ...apply, cvLanguage: 'en' }).cvLanguage).toBe('en');
    expect(candidateAccountApplySchema.parse(apply).cvLanguage).toBeUndefined();
    for (const cvLanguage of ['fr', 'EN', '', 'es,en', 1, null]) {
      expect(candidateAccountApplySchema.safeParse({ ...apply, cvLanguage }).success).toBe(false);
    }
  });

  it('builds the per-language CVs from the legacy CV of an older API profile', () => {
    const cv = { sizeBytes: 10, uploadedAt: '2026-12-01T00:00:00.000Z' };
    const profile = {
      id: '00000000-0000-4000-8000-000000000001',
      email: 'ana@example.com',
      name: 'Ana',
      phone: null,
      location: null,
      headline: null,
      summary: null,
      links: [],
      languages: [],
      locale: 'en',
      signInMethods: ['email'],
      consentVersion: 'careers-2026-12',
      createdAt: cv.uploadedAt,
      updatedAt: cv.uploadedAt,
    };
    expect(candidateAccountProfileSchema.parse({ ...profile, cv }).cvs).toEqual({ en: cv });
    expect(candidateAccountProfileSchema.parse({ ...profile, cv: null }).cvs).toEqual({});
    expect(candidateAccountProfileSchema.parse(profile).cvs).toEqual({});
    // Si la API ya manda cvs, manda cvs.
    expect(candidateAccountProfileSchema.parse({ ...profile, cv, cvs: { es: cv } }).cvs).toEqual({
      es: cv,
    });
    expect(
      candidateAccountProfileSchema.safeParse({ ...profile, cvs: { fr: cv, es: 1 } }).success,
    ).toBe(false);
  });

  it('tolerates a proposal without the document language (older API)', () => {
    const proposal = {
      name: null,
      headline: null,
      summary: null,
      location: null,
      phone: null,
      links: [],
      languages: [],
      promptRef: 'candidate-account-profile@1',
    };
    expect(candidateProfileProposalSchema.parse(proposal).documentLanguage).toBe('other');
    expect(
      candidateProfileProposalSchema.safeParse({ ...proposal, documentLanguage: 'fr' }).success,
    ).toBe(false);
  });
});
