import { ApiError } from '@google/genai';
import { describe, expect, it, vi } from 'vitest';
import { buildCvProfileRequest } from '../../prompts/cv-profile.js';
import { buildJobDraftRequest } from '../../prompts/job-draft.js';
import { GeminiTextProvider, type GeminiModelsClient } from './gemini-text.js';
import { ProviderError } from './provider-error.js';

const DRAFT = {
  title: 'Backend Engineer',
  description: 'Build APIs.',
  level: 'SENIOR',
  stack: ['Go'],
  template: 'API',
};

/** Devuelve el error con el que se rechaza la promesa (falla si se resuelve). */
async function rejectionOf<E>(promise: Promise<unknown>): Promise<E> {
  try {
    await promise;
  } catch (error) {
    return error as E;
  }
  throw new Error('expected a rejection');
}

function mockClient(impl: (...args: unknown[]) => Promise<unknown>) {
  const generateContent = vi.fn(impl);
  // Doble mínimo del SDK: solo `models.generateContent`.
  const client = { models: { generateContent } } as unknown as GeminiModelsClient;
  return { client, generateContent };
}

const jobRequest = buildJobDraftRequest({ brief: 'Senior Go backend engineer', language: 'en' });

async function kindOf(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ProviderError);
  return (error as ProviderError).kind;
}

describe('GeminiTextProvider', () => {
  it('requests JSON output with the schema and returns validated data and usage', async () => {
    const { client, generateContent } = mockClient(() =>
      Promise.resolve({
        text: JSON.stringify(DRAFT),
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, thoughtsTokenCount: 10 },
      }),
    );
    const provider = new GeminiTextProvider({ apiKey: 'k', model: 'gemini-test', client });
    const signal = new AbortController().signal;
    const result = await provider.generateStructured(jobRequest, { signal });

    expect(result).toMatchObject({
      data: DRAFT,
      provider: 'gemini',
      model: 'gemini-test',
      usage: { inputTokens: 120, outputTokens: 50 },
      attempts: 1,
    });
    const params = generateContent.mock.calls[0]?.[0] as {
      model: string;
      config: Record<string, unknown>;
      contents: { parts: unknown[] }[];
    };
    expect(params.model).toBe('gemini-test');
    expect(params.config.responseMimeType).toBe('application/json');
    expect(params.config.systemInstruction).toBe(jobRequest.system);
    expect(params.config.abortSignal).toBe(signal);
    const jsonSchema = params.config.responseJsonSchema as { type: string; required: string[] };
    expect(jsonSchema.type).toBe('object');
    expect(jsonSchema.required).toEqual(['title', 'description', 'level', 'stack', 'template']);
    expect(params.config.responseJsonSchema).not.toHaveProperty('$schema');
    expect(params.contents[0]?.parts).toEqual([{ text: jobRequest.user }]);
  });

  it('sends the CV PDF inline as base64 before the text', async () => {
    const { client, generateContent } = mockClient(() => Promise.resolve({ text: '{}' }));
    const provider = new GeminiTextProvider({ apiKey: 'k', client });
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    await provider.generateStructured(buildCvProfileRequest({ pdf })).catch(() => undefined);
    const params = generateContent.mock.calls[0]?.[0] as { contents: { parts: unknown[] }[] };
    expect(params.contents[0]?.parts[0]).toEqual({
      inlineData: { mimeType: 'application/pdf', data: 'JVBERg==' },
    });
    expect(provider.model).toBe('gemini-flash-lite-latest');
  });

  it('flags non-JSON and schema-invalid output as invalid_output, keeping usage', async () => {
    const usageMetadata = { promptTokenCount: 5, candidatesTokenCount: 5 };
    const notJson = mockClient(() => Promise.resolve({ text: 'not json', usageMetadata }));
    const error = await rejectionOf<ProviderError>(
      new GeminiTextProvider({ apiKey: 'k', client: notJson.client }).generateStructured(
        jobRequest,
      ),
    );
    expect(error).toMatchObject({ kind: 'invalid_output', usage: { inputTokens: 5 } });

    const wrong = mockClient(() => Promise.resolve({ text: '{"title":1}' }));
    expect(
      await kindOf(
        new GeminiTextProvider({ apiKey: 'k', client: wrong.client }).generateStructured(
          jobRequest,
        ),
      ),
    ).toBe('invalid_output');
  });

  it.each([
    [new ApiError({ message: 'quota', status: 429 }), 'rate_limited'],
    [new ApiError({ message: 'boom', status: 503 }), 'unavailable'],
    [new ApiError({ message: 'bad', status: 400 }), 'unavailable'],
    [new ApiError({ message: 'slow', status: 504 }), 'timeout'],
    [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'timeout'],
    [new TypeError('fetch failed'), 'unavailable'],
  ])('maps %s to %s', async (thrown, kind) => {
    const { client } = mockClient(() => Promise.reject(thrown));
    const provider = new GeminiTextProvider({ apiKey: 'k', client });
    expect(await kindOf(provider.generateStructured(jobRequest))).toBe(kind);
  });

  it('does not leak the provider message', async () => {
    const { client } = mockClient(() =>
      Promise.reject(new ApiError({ message: 'candidate jane@x.com', status: 500 })),
    );
    const error = await rejectionOf<Error>(
      new GeminiTextProvider({ apiKey: 'k', client }).generateStructured(jobRequest),
    );
    expect(error.message).not.toContain('jane');
  });
});
