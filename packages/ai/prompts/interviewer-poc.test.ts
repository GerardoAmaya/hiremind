import { describe, expect, it } from 'vitest';
import { interviewerPocPrompt } from './interviewer-poc.js';
import { promptRef } from './types.js';

describe('interviewerPocPrompt', () => {
  it('is versioned', () => {
    expect(promptRef(interviewerPocPrompt)).toBe('interviewer-poc@1');
  });

  it('renders per language', () => {
    expect(interviewerPocPrompt.render({ language: 'es' })).toContain('Lucía');
    expect(interviewerPocPrompt.render({ language: 'en' })).toContain('English');
  });
});
