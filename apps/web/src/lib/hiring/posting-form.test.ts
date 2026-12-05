import { describe, expect, it } from 'vitest';
import { emptyJobForm, validateJobStep } from './job-form';
import {
  emptyPostingForm,
  normalizePostingItem,
  parseAmount,
  postingFieldOf,
  postingPatch,
  postingProblems,
  postingValues,
  type PostingForm,
} from './posting-form';

const base = {
  ...emptyJobForm('en'),
  title: 'Frontend engineer',
  description: 'Own the design system and the web app.',
  stackText: 'React, TypeScript',
};

const posting = (patch: Partial<PostingForm>): PostingForm => ({ ...emptyPostingForm(), ...patch });

describe('posting form', () => {
  it('sends nulls and empty lists when nothing is filled', () => {
    expect(postingValues(emptyPostingForm())).toEqual({
      workplaceType: null,
      employmentType: null,
      location: null,
      salary: null,
      showSalary: false,
      responsibilities: [],
      requirements: [],
      benefits: [],
    });
    expect(validateJobStep(base, 0).ok).toBe(true);
  });

  it('parses amounts with separators and rejects anything else', () => {
    expect(parseAmount('1,800')).toBe(1800);
    expect(parseAmount(' 2 500 ')).toBe(2500);
    expect(Number.isNaN(parseAmount('12k'))).toBe(true);
    expect(Number.isNaN(parseAmount('-5'))).toBe(true);
  });

  it('builds a valid patch for a remote role with a shown salary', () => {
    const form = posting({
      workplaceType: 'REMOTE',
      employmentType: 'FULL_TIME',
      country: 'SV',
      city: ' San Salvador ',
      salaryEnabled: true,
      salaryMin: '1,800',
      salaryMax: '2500',
      currency: 'USD',
      period: 'MONTH',
      showSalary: true,
      benefits: ['Health insurance'],
    });
    expect(postingProblems(form)).toEqual({});
    expect(postingPatch(form)).toMatchObject({
      workplaceType: 'REMOTE',
      location: { country: 'SV', city: 'San Salvador' },
      salary: { min: 1800, max: 2500, currency: 'USD', period: 'MONTH' },
      showSalary: true,
      benefits: ['Health insurance'],
    });
    expect(validateJobStep({ ...base, posting: form }, 0).ok).toBe(true);
  });

  it('flags a city without country and an inverted salary range on their fields', () => {
    const form = posting({
      city: 'Madrid',
      salaryEnabled: true,
      salaryMin: '5000',
      salaryMax: '100',
      showSalary: true,
    });
    expect(postingProblems(form)).toEqual({ location: true, salary: true });
    expect(postingPatch(form)).toBeNull();
    // "Mostrar salario" nunca viaja sin un rango válido.
    expect(postingValues(form).showSalary).toBe(false);
    const step = validateJobStep({ ...base, posting: form }, 0);
    expect(step.ok).toBe(false);
    if (!step.ok) expect(Object.keys(step.errors).sort()).toEqual(['location', 'salary']);
  });

  it('drops the salary when the range is removed', () => {
    const form = posting({
      salaryEnabled: false,
      salaryMin: '10',
      salaryMax: '20',
      showSalary: true,
    });
    expect(postingValues(form)).toMatchObject({ salary: null, showSalary: false });
  });

  it('maps form keys to the contract field that holds them', () => {
    expect(postingFieldOf('city')).toBe('location');
    expect(postingFieldOf('currency')).toBe('salary');
    expect(postingFieldOf('benefits')).toBe('benefits');
  });

  it('normalizes list items to one line and rejects blanks', () => {
    expect(normalizePostingItem('  Ship\n features  ')).toBe('Ship features');
    expect(normalizePostingItem(' ')).toBeNull();
    expect(normalizePostingItem('x'.repeat(201))).toBeNull();
  });
});
