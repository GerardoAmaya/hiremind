import { describe, expect, it } from 'vitest';
import {
  careersProfileInputSchema,
  careersSitemapQuerySchema,
  orgSlugInputSchema,
  publicJobDetailSchema,
} from './careers.js';
import { jobInputSchema, jobPatchSchema } from './hiring.js';
import {
  COUNTRY_CODES,
  CURRENCY_CODES,
  jobLocationSchema,
  POSTING_LIST_MAX_ITEMS,
  postingListSchema,
  salaryRangeSchema,
} from './job-posting.js';

const baseJob = {
  title: 'Backend engineer',
  description: 'Construye APIs con NestJS y PostgreSQL para clientes reales.',
  level: 'MID',
  stack: ['TypeScript'],
  language: 'es',
  template: 'API',
  behavioralPersonaId: '0190b6f0-0000-7000-8000-000000000001',
  defensePersonaId: '0190b6f0-0000-7000-8000-000000000002',
} as const;

describe('job posting contract', () => {
  it('keeps old payloads valid: every posting field defaults to empty', () => {
    const parsed = jobInputSchema.parse(baseJob);
    expect(parsed).toMatchObject({
      workplaceType: null,
      employmentType: null,
      location: null,
      salary: null,
      showSalary: false,
      responsibilities: [],
      requirements: [],
      benefits: [],
    });
  });

  it('accepts a full posting', () => {
    const parsed = jobInputSchema.parse({
      ...baseJob,
      workplaceType: 'HYBRID',
      employmentType: 'FULL_TIME',
      location: { country: 'SV', city: 'San Salvador' },
      salary: { min: 1500, max: 2500, currency: 'USD', period: 'MONTH' },
      showSalary: true,
      responsibilities: ['Diseñar endpoints'],
      requirements: ['3 años con Node.js'],
      benefits: ['Seguro médico'],
    });
    expect(parsed.location).toEqual({ country: 'SV', city: 'San Salvador' });
  });

  it('only accepts ISO 3166 alpha-2 countries and ISO 4217 currencies from the closed lists', () => {
    expect(COUNTRY_CODES).toContain('MX');
    expect(CURRENCY_CODES).toContain('EUR');
    expect(jobLocationSchema.safeParse({ country: 'XX', city: null }).success).toBe(false);
    expect(jobLocationSchema.safeParse({ country: 'mx', city: null }).success).toBe(false);
    expect(
      salaryRangeSchema.safeParse({ min: 1, max: 2, currency: 'BTC', period: 'YEAR' }).success,
    ).toBe(false);
  });

  it('rejects markup, control characters and URLs in the city', () => {
    for (const city of ['<script>', 'São Paulo\u0000', 'https://evil.test', '{{x}}']) {
      expect(jobLocationSchema.safeParse({ country: 'BR', city }).success).toBe(false);
    }
    expect(jobLocationSchema.safeParse({ country: 'BR', city: 'São Paulo' }).success).toBe(true);
    expect(jobLocationSchema.safeParse({ country: 'CI', city: "Côte d'Ivoire" }).success).toBe(
      true,
    );
  });

  it('validates the salary range', () => {
    const ok = { min: 100, max: 200, currency: 'USD', period: 'YEAR' };
    expect(salaryRangeSchema.safeParse(ok).success).toBe(true);
    expect(salaryRangeSchema.safeParse({ ...ok, min: 300 }).success).toBe(false);
    expect(salaryRangeSchema.safeParse({ ...ok, min: -1 }).success).toBe(false);
    expect(salaryRangeSchema.safeParse({ ...ok, max: 10.5 }).success).toBe(false);
    expect(salaryRangeSchema.safeParse({ ...ok, min: 0, max: 0 }).success).toBe(false);
    expect(salaryRangeSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });

  it('caps the structured lists', () => {
    const many = Array.from({ length: POSTING_LIST_MAX_ITEMS + 1 }, (_, i) => `Punto ${String(i)}`);
    expect(postingListSchema.safeParse(many).success).toBe(false);
    expect(postingListSchema.safeParse(['x'.repeat(201)]).success).toBe(false);
    expect(postingListSchema.safeParse(['línea\ncon salto']).success).toBe(false);
  });

  it('is a strict whitelist on PATCH too', () => {
    expect(jobPatchSchema.safeParse({ workplaceType: 'MOON' }).success).toBe(false);
    expect(jobPatchSchema.safeParse({ published: true }).success).toBe(false);
    expect(jobPatchSchema.safeParse({ showSalary: true }).success).toBe(true);
  });

  it('public detail tolerates an older API without posting fields', () => {
    const parsed = publicJobDetailSchema.parse({
      organization: { name: 'Acme', slug: 'acme' },
      job: {
        id: '0190b6f0-0000-7000-8000-000000000003',
        title: 'QA',
        category: 'QA',
        level: 'JUNIOR',
        language: 'es',
        stack: [],
        postedAt: '2026-12-01T00:00:00.000Z',
        description: 'x',
        process: 'CHALLENGE',
      },
      consentVersion: 'careers-2026-12',
    });
    expect(parsed.job.salary).toBeNull();
    expect(parsed.organization.logoVersion).toBeNull();
  });
});

describe('careers profile contract', () => {
  const valid = {
    about: 'Hacemos software contable.',
    website: 'https://acme.example.com/about',
    size: 'SIZE_11_50',
    industry: 'Fintech',
  } as const;

  it('accepts a valid profile and turns blanks into null', () => {
    expect(careersProfileInputSchema.parse(valid)).toEqual(valid);
    expect(
      careersProfileInputSchema.parse({ about: '  ', website: '', size: null, industry: '' }),
    ).toEqual({ about: null, website: null, size: null, industry: null });
  });

  it('only accepts https websites with a domain and without credentials or ports', () => {
    for (const website of [
      'http://acme.com',
      'javascript:alert(1)',
      'data:text/html,hi',
      'https://user:pass@acme.com',
      'https://acme.com:8443',
      'https://localhost',
      'https://127.0.0.1',
      `https://acme.com/${'a'.repeat(200)}`,
    ]) {
      expect(careersProfileInputSchema.safeParse({ ...valid, website }).success, website).toBe(
        false,
      );
    }
  });

  it('rejects unknown keys and an over-long about', () => {
    expect(careersProfileInputSchema.safeParse({ ...valid, logoKey: 'x' }).success).toBe(false);
    expect(careersProfileInputSchema.safeParse({ ...valid, about: 'a'.repeat(601) }).success).toBe(
      false,
    );
    expect(careersProfileInputSchema.safeParse({ ...valid, size: 'HUGE' }).success).toBe(false);
  });

  it('reserves the sitemap slug and bounds the sitemap page', () => {
    expect(orgSlugInputSchema.safeParse('sitemap').success).toBe(false);
    expect(careersSitemapQuerySchema.parse({}).page).toBe(0);
    expect(careersSitemapQuerySchema.safeParse({ page: '-1' }).success).toBe(false);
    expect(careersSitemapQuerySchema.safeParse({ page: '1', x: '1' }).success).toBe(false);
  });
});
