import { describe, expect, it } from 'vitest';
import { SAMPLE_PROFILE } from '../test/fake-ai.js';
import { careersCaptchaMode, excerpt } from './careers-public.service.js';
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
