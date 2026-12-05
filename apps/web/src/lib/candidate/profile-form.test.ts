import { describe, expect, it } from 'vitest';
import type { CandidateProfileProposal } from '@hiremind/shared';
import {
  applyProposal,
  normalizeLanguage,
  normalizeLink,
  proposalRows,
  validateProfileForm,
  type ProfileField,
  type ProfileFormState,
} from './profile-form';

const form: ProfileFormState = {
  name: 'Ana Aspirante',
  headline: '',
  location: 'San Salvador, SV',
  phone: '',
  summary: '',
  links: [],
  languages: ['Español'],
  locale: 'es',
};

const proposal: CandidateProfileProposal = {
  name: 'Ana Aspirante',
  headline: 'Backend developer',
  summary: null,
  location: 'Santa Ana, SV',
  phone: null,
  links: ['https://github.com/ana'],
  languages: ['Español', 'Inglés (C1)'],
  documentLanguage: 'es',
  promptRef: 'candidate-account-profile@2',
};

describe('profile form', () => {
  it('validates with the API whitelist and reports fields', () => {
    expect(validateProfileForm(form)).toMatchObject({ ok: true, input: { phone: null } });
    const bad = validateProfileForm({
      ...form,
      name: 'A',
      phone: 'llámame',
      links: ['javascript:alert(1)'],
      languages: ['Inglés', 'inglés'],
    });
    expect(bad).toEqual({
      ok: false,
      errors: { name: true, phone: true, links: true, languages: true },
    });
  });

  it('normalizes links and languages', () => {
    expect(normalizeLink(' https://ana.dev ')).toBe('https://ana.dev');
    expect(normalizeLink('ana.dev')).toBeNull();
    expect(normalizeLink('http://localhost:3000')).toBeNull();
    expect(normalizeLanguage('  Inglés   (C1) ')).toBe('Inglés (C1)');
    expect(normalizeLanguage('   ')).toBeNull();
  });

  it('marks only proposals that change something', () => {
    const rows = proposalRows(form, proposal);
    const changed = rows.filter((row) => row.changed).map((row) => row.field);
    expect(changed).toEqual(['headline', 'location', 'links', 'languages']);
    expect(rows.find((row) => row.field === 'summary')?.proposed).toBe('');
  });

  it('applies only the selected, edited fields and never saves', () => {
    const selected = new Set<ProfileField>(['headline', 'links']);
    const { form: next, applied } = applyProposal(
      form,
      { headline: 'Backend developer (Node)', links: ['https://github.com/ana'], location: 'X' },
      selected,
    );
    expect(applied).toBe(2);
    expect(next.headline).toBe('Backend developer (Node)');
    expect(next.links).toEqual(['https://github.com/ana']);
    expect(next.location).toBe(form.location);
    // El original no cambia (sin mutaciones).
    expect(form.links).toEqual([]);
  });
});
