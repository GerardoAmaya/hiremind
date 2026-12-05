import { describe, expect, it } from 'vitest';
import {
  applicationFormSchema,
  applicationListQuerySchema,
  applicationTokenRequestSchema,
  CAREERS_CONSENT_VERSION,
  CAREERS_PERKS_MAX,
  CAREERS_TAGLINE_MAX,
  CAREERS_VALUES_MAX,
  careersBrandInputSchema,
  careersSettingsInputSchema,
  orgSlugParamSchema,
  publicCareersPageSchema,
  publicJobDetailSchema,
  safeSocialLink,
} from './careers.js';

const valid = {
  name: 'Ana Pérez',
  email: 'Ana@Example.com',
  consent: 'true',
  consentVersion: CAREERS_CONSENT_VERSION,
};

describe('careers contracts', () => {
  it('accepts a minimal application and normalizes the email', () => {
    const parsed = applicationFormSchema.parse(valid);
    expect(parsed.email).toBe('ana@example.com');
    expect(parsed.locale).toBe('es');
  });

  it('is a strict whitelist: unknown fields are rejected', () => {
    expect(applicationFormSchema.safeParse({ ...valid, role: 'OWNER' }).success).toBe(false);
  });

  it('requires explicit consent with the current policy version', () => {
    expect(applicationFormSchema.safeParse({ ...valid, consent: 'false' }).success).toBe(false);
    expect(applicationFormSchema.safeParse({ ...valid, consentVersion: 'old' }).success).toBe(
      false,
    );
  });

  it('accepts at most three http(s) links with a real domain, never other schemes', () => {
    const ok = applicationFormSchema.parse({
      ...valid,
      links: 'https://github.com/ana\nhttps://ana.dev',
    });
    expect(ok.links).toEqual(['https://github.com/ana', 'https://ana.dev']);
    for (const links of [
      'javascript:alert(1)',
      'http://localhost:8080',
      'http://169.254.169.254/latest',
      'https://a.dev\nhttps://b.dev\nhttps://c.dev\nhttps://d.dev',
    ]) {
      expect(applicationFormSchema.safeParse({ ...valid, links }).success, links).toBe(false);
    }
  });

  it('caps the free text and rejects control characters in the name', () => {
    expect(
      applicationFormSchema.safeParse({ ...valid, motivation: 'x'.repeat(1001) }).success,
    ).toBe(false);
    expect(applicationFormSchema.safeParse({ ...valid, name: 'Ana\u0000' }).success).toBe(false);
  });

  it('validates slugs and reserves the fixed /careers segments', () => {
    expect(careersSettingsInputSchema.parse({ slug: ' Acme-Labs ' }).slug).toBe('acme-labs');
    for (const slug of ['ab', '-acme', 'acme--labs', 'acme_labs', 'confirm', 'delete']) {
      expect(careersSettingsInputSchema.safeParse({ slug }).success, slug).toBe(false);
    }
    expect(orgSlugParamSchema.safeParse('acme-1a2b3c').success).toBe(true);
    expect(orgSlugParamSchema.safeParse('../etc').success).toBe(false);
  });

  it('accepts only url-safe tokens of a sane length', () => {
    expect(applicationTokenRequestSchema.safeParse({ token: 'a'.repeat(43) }).success).toBe(true);
    expect(applicationTokenRequestSchema.safeParse({ token: 'a'.repeat(10) }).success).toBe(false);
    expect(
      applicationTokenRequestSchema.safeParse({ token: `${'a'.repeat(40)}' OR 1=1` }).success,
    ).toBe(false);
  });

  it('never lets the inbox query pending applications', () => {
    expect(applicationListQuerySchema.safeParse({ status: 'PENDING_CONFIRMATION' }).success).toBe(
      false,
    );
    expect(applicationListQuerySchema.safeParse({ status: 'NEW' }).success).toBe(true);
  });
});

describe('public careers payload (A2 summary fields)', () => {
  const job = {
    id: '6f1d3b52-8a39-4a5e-9a0b-2d6c1f0e7a11',
    title: 'Backend',
    category: 'ENGINEERING',
    level: 'MID',
    language: 'es',
    stack: [],
    excerpt: '',
    postedAt: '2026-12-01T10:00:00.000Z',
  };
  const organization = { name: 'Acme', slug: 'acme' };

  it('an older API without process, salary or benefitsSummary still parses (deploy skew)', () => {
    const page = publicCareersPageSchema.parse({ organization, jobs: [job] });
    expect(page.jobs[0]).toMatchObject({ process: null, salary: null, workplaceType: null });
    expect(page.benefitsSummary).toEqual([]);
  });

  it('a broken brand or NULL perks fall back to amber and no perks instead of failing', () => {
    const page = publicCareersPageSchema.parse({
      organization: {
        ...organization,
        perks: null,
        // Una API anterior sin brandHover: tokens incompletos.
        brand: {
          dark: {
            brand: '#ffb224',
            brandText: '#ffb224',
            brandMark: '#ffb224',
            onBrand: '#0b0c0e',
          },
          light: {
            brand: '#bd8100',
            brandText: '#8a5800',
            brandMark: '#a87200',
            onBrand: '#0b0c0e',
          },
        },
      },
      jobs: [],
    });
    expect(page.organization.perks).toEqual([]);
    expect(page.organization.brand).toBeNull();
  });

  it('accepts the new fields and rejects more than 9 benefits or a zero count', () => {
    const salary = { min: 1000, max: 2000, currency: 'USD', period: 'MONTH' };
    const page = publicCareersPageSchema.parse({
      organization,
      jobs: [{ ...job, process: 'TECHNICAL_INTERVIEW', salary }],
      benefitsSummary: [{ label: 'Seguro médico', count: 1 }],
    });
    expect(page.jobs[0]?.salary).toEqual(salary);
    expect(page.jobs[0]?.process).toBe('TECHNICAL_INTERVIEW');
    const ten = Array.from({ length: 10 }, (_, i) => ({ label: `B${String(i)}`, count: 1 }));
    expect(
      publicCareersPageSchema.safeParse({ organization, jobs: [], benefitsSummary: ten }).success,
    ).toBe(false);
    expect(
      publicCareersPageSchema.safeParse({
        organization,
        jobs: [],
        benefitsSummary: [{ label: 'x', count: 0 }],
      }).success,
    ).toBe(false);
  });

  it('the detail still requires its process mode', () => {
    const base: Partial<typeof job> = { ...job };
    delete base.excerpt;
    const detail = { organization, consentVersion: CAREERS_CONSENT_VERSION };
    expect(
      publicJobDetailSchema.safeParse({ ...detail, job: { ...base, description: 'x' } }).success,
    ).toBe(false);
    const parsed = publicJobDetailSchema.parse({
      ...detail,
      job: { ...base, description: 'x', process: 'CHALLENGE' },
    });
    expect(parsed.job.salary).toBeNull();
  });
});

describe('careersBrandInputSchema (phase B)', () => {
  const base = {
    brandColor: null,
    tagline: null,
    responseSlaDays: null,
    foundedYear: null,
    headquarters: null,
    values: [],
    perks: [],
    socialLinks: {},
  };

  it('accepts an empty brand and normalizes the color', () => {
    expect(careersBrandInputSchema.parse(base)).toEqual({ ...base, socialLinks: {} });
    const parsed = careersBrandInputSchema.parse({ ...base, brandColor: ' #0057FF ' });
    expect(parsed.brandColor).toBe('#0057ff');
    expect(careersBrandInputSchema.parse({ ...base, brandColor: '' }).brandColor).toBeNull();
  });

  it('refuses CSS-injection and malformed colors', () => {
    for (const brandColor of ['#000;}body{display:none', '#fff', 'red', '#12345g', 'url(x)']) {
      expect(careersBrandInputSchema.safeParse({ ...base, brandColor }).success).toBe(false);
    }
  });

  it('is strict: unknown keys are refused at every level', () => {
    expect(careersBrandInputSchema.safeParse({ ...base, isDemo: true }).success).toBe(false);
    expect(
      careersBrandInputSchema.safeParse({
        ...base,
        socialLinks: { facebook: 'https://facebook.com/a' },
      }).success,
    ).toBe(false);
    expect(
      careersBrandInputSchema.safeParse({
        ...base,
        headquarters: { city: 'San Salvador', country: 'SV', lat: 1 },
      }).success,
    ).toBe(false);
  });

  it('bounds the tagline, SLA days and founded year', () => {
    const ok = careersBrandInputSchema.parse({
      ...base,
      tagline: '  Software contable para PyMEs  ',
      responseSlaDays: 5,
      foundedYear: 2015,
    });
    expect(ok.tagline).toBe('Software contable para PyMEs');
    for (const patch of [
      { tagline: 'x'.repeat(CAREERS_TAGLINE_MAX + 1) },
      { tagline: 'a\nb' },
      { responseSlaDays: 0 },
      { responseSlaDays: 31 },
      { responseSlaDays: 2.5 },
      { foundedYear: 1799 },
      { foundedYear: new Date().getUTCFullYear() + 1 },
    ]) {
      expect(careersBrandInputSchema.safeParse({ ...base, ...patch }).success).toBe(false);
    }
  });

  it('validates headquarters with the city whitelist and ISO countries', () => {
    expect(
      careersBrandInputSchema.parse({
        ...base,
        headquarters: { city: 'San Salvador', country: 'SV' },
      }).headquarters,
    ).toEqual({ city: 'San Salvador', country: 'SV' });
    for (const headquarters of [
      { city: '<img src=x>', country: 'SV' },
      { city: 'San Salvador', country: 'ZZ' },
      // Una letra fuera del plano básico: 2 unidades UTF-16 pero 1 carácter (el CHECK pide 2).
      { city: '𝔸', country: 'SV' },
      { city: '𠀀', country: 'SV' },
    ]) {
      expect(careersBrandInputSchema.safeParse({ ...base, headquarters }).success).toBe(false);
    }
  });

  it('caps values and perks; perks are trimmed and deduplicated case-insensitively', () => {
    const parsed = careersBrandInputSchema.parse({
      ...base,
      values: [{ title: 'Claridad', text: 'Decimos lo que pensamos.' }],
      perks: [' Seguro médico ', 'seguro médico', '', 'Horario flexible'],
    });
    expect(parsed.perks).toEqual(['Seguro médico', 'Horario flexible']);
    expect(
      careersBrandInputSchema.safeParse({
        ...base,
        values: Array.from({ length: CAREERS_VALUES_MAX + 1 }, () => ({ title: 'a', text: '' })),
      }).success,
    ).toBe(false);
    expect(
      careersBrandInputSchema.safeParse({ ...base, values: [{ title: '', text: 'x' }] }).success,
    ).toBe(false);
    expect(
      careersBrandInputSchema.safeParse({
        ...base,
        perks: Array.from({ length: CAREERS_PERKS_MAX + 1 }, (_, i) => `perk ${String(i)}`),
      }).success,
    ).toBe(false);
  });

  it('social links: https only, per-network host allowlist, no credentials or ports', () => {
    const parsed = careersBrandInputSchema.parse({
      ...base,
      socialLinks: {
        linkedin: 'https://www.linkedin.com/company/techteam',
        github: 'https://github.com/techteam',
        x: 'https://twitter.com/techteam',
        instagram: '',
      },
    });
    expect(parsed.socialLinks).toEqual({
      linkedin: 'https://www.linkedin.com/company/techteam',
      github: 'https://github.com/techteam',
      x: 'https://twitter.com/techteam',
    });
    for (const socialLinks of [
      { linkedin: 'http://linkedin.com/company/a' },
      { linkedin: 'https://evil.com/linkedin.com' },
      { linkedin: 'https://linkedin.com.evil.com/a' },
      { github: 'https://user:pass@github.com/a' },
      { github: 'https://github.com:8443/a' },
      { x: 'javascript:alert(1)' },
      { instagram: 'https://github.com/a' },
    ]) {
      expect(careersBrandInputSchema.safeParse({ ...base, socialLinks }).success).toBe(false);
    }
  });

  it('safeSocialLink re-checks a stored value before it is rendered', () => {
    expect(safeSocialLink('github', 'https://github.com/a')).toBe('https://github.com/a');
    expect(safeSocialLink('github', 'https://gist.github.com/a')).toBeNull();
    expect(safeSocialLink('x', 42)).toBeNull();
  });
});
