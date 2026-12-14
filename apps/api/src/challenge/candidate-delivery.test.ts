import { CANDIDATE_DELIVERY_BRANCH } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { deliveryRef } from './candidate-challenge-state.js';
import { renderChallengeMarkdown } from './challenge-markdown.js';

const base = {
  language: 'en' as const,
  title: 'Task tracker',
  businessContext: 'ctx',
  stories: [],
  contract: [],
  deadlineAt: new Date('2026-12-10T12:00:00Z'),
  durationMinutes: 60,
  aiAllowed: true,
};

describe('deliveryRef', () => {
  it('new repos count only the delivery branch, never main', () => {
    const ref = deliveryRef({ deliveryBranch: CANDIDATE_DELIVERY_BRANCH, defaultBranch: 'main' });
    expect(ref).toBe('refs/heads/solution');
    expect(ref).not.toBe('refs/heads/main');
  });

  it('old repos (no marker) keep counting the default branch', () => {
    expect(deliveryRef({ deliveryBranch: null, defaultBranch: 'develop' })).toBe(
      'refs/heads/develop',
    );
    expect(deliveryRef({ deliveryBranch: null, defaultBranch: null })).toBe('refs/heads/main');
  });
});

describe('CHALLENGE.md delivery instructions', () => {
  it('names the exact branch, says it already exists and that main does not count (en/es)', () => {
    const en = renderChallengeMarkdown({ ...base, deliveryBranch: 'solution' });
    expect(en).toContain('## How to deliver');
    expect(en).toContain('The `solution` branch already exists');
    expect(en).toContain('Pushes to `main` do not count');
    expect(en).toContain('open a Pull Request from `solution` into `main`');
    expect(en).toContain('create it with that name from `main`');
    const es = renderChallengeMarkdown({ ...base, language: 'es', deliveryBranch: 'solution' });
    expect(es).toContain('## Cómo entregar');
    expect(es).toContain('La rama `solution` ya existe');
    expect(es).toContain('no cuentan como entrega');
  });

  it('old repos keep the previous text without a delivery section', () => {
    for (const deliveryBranch of [undefined, null]) {
      const md = renderChallengeMarkdown({ ...base, deliveryBranch });
      expect(md).not.toContain('How to deliver');
      expect(md).toContain('Only pushes to the default branch received before that time count');
    }
  });
});
