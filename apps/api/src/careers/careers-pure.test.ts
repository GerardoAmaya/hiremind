import { describe, expect, it } from 'vitest';
import { SAMPLE_PROFILE } from '../test/fake-ai.js';
import { publicSalaryOf } from '../jobs/job-posting.js';
import { brandOf } from './careers-profile.js';
import { careersCaptchaMode, excerpt, summarizeBenefits } from './careers-public.service.js';
import { computeFit, normalizeSkill } from './fit.js';

describe('careersCaptchaMode', () => {
  it('always verifies when a secret is configured', () => {
    for (const NODE_ENV of ['production', 'development', 'test'] as const) {
      expect(
        careersCaptchaMode({
          NODE_ENV,
          TURNSTILE_SECRET_KEY: 'secret',
          CAREERS_TURNSTILE_BYPASS: true,
        }),
      ).toBe('verify');
    }
  });

  it('fails closed in production without a secret, even with the bypass flag', () => {
    expect(
      careersCaptchaMode({
        NODE_ENV: 'production',
        TURNSTILE_SECRET_KEY: undefined,
        CAREERS_TURNSTILE_BYPASS: true,
      }),
    ).toBe('reject');
  });

  it('only bypasses outside production with the explicit flag', () => {
    expect(
      careersCaptchaMode({
        NODE_ENV: 'development',
        TURNSTILE_SECRET_KEY: undefined,
        CAREERS_TURNSTILE_BYPASS: true,
      }),
    ).toBe('bypass');
    expect(
      careersCaptchaMode({
        NODE_ENV: 'test',
        TURNSTILE_SECRET_KEY: undefined,
        CAREERS_TURNSTILE_BYPASS: false,
      }),
    ).toBe('reject');
  });
});

describe('summarizeBenefits', () => {
  it('counts " Seguro médico " and "seguro médico" as one label, keeping the first casing', () => {
    const summary = summarizeBenefits([
      { benefits: [' Seguro médico ', 'Horario flexible'] },
      { benefits: ['seguro médico'] },
      { benefits: ['SEGURO   MÉDICO', 'Bono anual'] },
    ]);
    expect(summary).toEqual([
      { label: 'Seguro médico', count: 3 },
      { label: 'Horario flexible', count: 1 },
      { label: 'Bono anual', count: 1 },
    ]);
  });

  it('counts a benefit once per job even if the job repeats it, and skips blanks', () => {
    expect(summarizeBenefits([{ benefits: ['Bono', 'bono ', '   ', ''] }])).toEqual([
      { label: 'Bono', count: 1 },
    ]);
  });

  it('sorts by count (ties in order of appearance) and caps at 9', () => {
    const labels = Array.from({ length: 12 }, (_, i) => `Beneficio ${String(i)}`);
    const summary = summarizeBenefits([
      { benefits: labels },
      { benefits: ['Beneficio 11', 'Beneficio 5'] },
      { benefits: ['beneficio 11'] },
    ]);
    expect(summary).toHaveLength(9);
    expect(summary.slice(0, 3)).toEqual([
      { label: 'Beneficio 11', count: 3 },
      { label: 'Beneficio 5', count: 2 },
      { label: 'Beneficio 0', count: 1 },
    ]);
    expect(summary.every((item) => item.count > 0)).toBe(true);
  });

  it('is empty without jobs or benefits', () => {
    expect(summarizeBenefits([])).toEqual([]);
    expect(summarizeBenefits([{ benefits: [] }])).toEqual([]);
  });
});

describe('publicSalaryOf (the one public salary rule)', () => {
  const row = {
    showSalary: true,
    salaryMin: 1800,
    salaryMax: 2600,
    salaryCurrency: 'USD',
    salaryPeriod: 'MONTH' as const,
  };

  it('only returns the salary when the job opted in and the range is complete', () => {
    expect(publicSalaryOf(row)).toEqual({ min: 1800, max: 2600, currency: 'USD', period: 'MONTH' });
    expect(publicSalaryOf({ ...row, showSalary: false })).toBeNull();
    expect(publicSalaryOf({ ...row, salaryMax: null })).toBeNull();
    expect(publicSalaryOf({ ...row, salaryCurrency: 'DOGE' })).toBeNull();
  });
});

describe('excerpt', () => {
  it('flattens markdown and cuts on a word boundary', () => {
    expect(excerpt('## Hola\n\n**mundo**  feliz')).toBe('Hola mundo feliz');
    const long = 'palabra '.repeat(60);
    const cut = excerpt(long, 50);
    expect(cut.length).toBeLessThanOrEqual(51);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut).not.toContain('palabr…');
  });
});

describe('computeFit', () => {
  it('matches stack against profile skills ignoring case and punctuation', () => {
    expect(normalizeSkill('Node.js')).toBe(normalizeSkill('nodejs'));
    const fit = computeFit(
      { stack: ['typescript', 'NestJS', 'Postgre SQL'], level: 'SENIOR' },
      { ...SAMPLE_PROFILE, skills: ['TypeScript', 'PostgreSQL'] },
    );
    expect(fit).toEqual({
      matchedSkills: ['typescript', 'Postgre SQL'],
      stackSize: 3,
      seniority: 'below',
    });
  });

  it('gives no signal without a profile', () => {
    expect(computeFit({ stack: ['Go'], level: 'MID' }, null)).toBeNull();
    expect(computeFit({ stack: [], level: 'JUNIOR' }, SAMPLE_PROFILE)?.seniority).toBe('above');
  });
});

describe('brandOf (re-validates the stored brand on read)', () => {
  const row = {
    brandColor: '#0057ff',
    careersTagline: null,
    responseSlaDays: null,
    foundedYear: null,
    hqCity: null,
    hqCountry: null,
    careersValues: [],
    careersPerks: ['Remoto'],
    socialLinks: {},
  };

  it('a NULL perks column (manual fix, backfill) reads as an empty list, never null', () => {
    expect(brandOf({ ...row, careersPerks: null }).perks).toEqual([]);
    expect(brandOf(row).perks).toEqual(['Remoto']);
  });

  it('drops a color that is not lowercase #rrggbb', () => {
    expect(brandOf({ ...row, brandColor: 'red;}' }).brandColor).toBeNull();
  });
});
