import { describe, expect, it } from 'vitest';
import {
  applicationFormSchema,
  applicationListQuerySchema,
  applicationTokenRequestSchema,
  CAREERS_CONSENT_VERSION,
  careersSettingsInputSchema,
  orgSlugParamSchema,
  publicCareersPageSchema,
  publicJobDetailSchema,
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
