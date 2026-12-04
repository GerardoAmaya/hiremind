import { candidateProfileExtractionSchema } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { routesForProviders } from '../src/llm/factory.js';
import { DEFAULT_AI_ROUTES } from '../src/llm/service.js';
import type { LlmProvider } from '../src/llm/types.js';
import {
  buildCandidateAccountProfileRequest,
  candidateAccountProfilePrompt,
} from './candidate-account-profile.js';
import { promptRef } from './types.js';

describe('candidate-account-profile prompt', () => {
  it('is versioned', () => {
    expect(promptRef(candidateAccountProfilePrompt)).toBe('candidate-account-profile@1');
  });

  it('builds a request with the PDF, schema, injection guard and a single retry', () => {
    const pdf = new Uint8Array([1, 2, 3]);
    const request = buildCandidateAccountProfileRequest({ pdf });
    expect(request).toMatchObject({
      task: 'candidate_profile_import',
      promptRef: 'candidate-account-profile@1',
      document: { mimeType: 'application/pdf', data: pdf },
      maxInvalidOutputRetries: 1,
    });
    expect(request.schema).toBe(candidateProfileExtractionSchema);
    expect(request.system).toContain('untrusted DATA');
    expect(request.system).toContain('Never a street address');
    // Estático (cacheable): no depende del PDF.
    expect(buildCandidateAccountProfileRequest({ pdf: new Uint8Array([9]) }).system).toBe(
      request.system,
    );
  });

  it('always runs on the free provider, never on the paid one', () => {
    expect(DEFAULT_AI_ROUTES.candidate_profile_import).toEqual({ provider: 'gemini' });
    const fake = { id: 'anthropic', model: 'x' } as unknown as LlmProvider;
    const gemini = { id: 'gemini', model: 'y' } as unknown as LlmProvider;
    const routes = routesForProviders({ anthropic: fake, gemini });
    expect(routes.candidate_profile_import).toBeUndefined();
  });
});
