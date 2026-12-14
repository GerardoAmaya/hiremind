import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { buildCvProfileRequest } from '../../prompts/cv-profile.js';
import { buildJobDraftRequest } from '../../prompts/job-draft.js';
import { AnthropicProvider, mapAnthropicError } from './anthropic.js';
import { ProviderError } from './provider-error.js';

const DRAFT = {
  title: 'Frontend Engineer',
  description: 'Build UIs.',
  level: 'JUNIOR',
  stack: ['React'],
  template: 'FULLSTACK',
};

const usage = {
  input_tokens: 100,
  output_tokens: 30,
  cache_creation_input_tokens: 20,
  cache_read_input_tokens: 5,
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
  // `parse` registra los argumentos; `stream` lo envuelve como el SDK (finalMessage()).
  const parse = vi.fn(impl);
  const stream = (...args: unknown[]) => ({
    finalMessage: () =>
      Promise.resolve().then(() => (parse as (...a: unknown[]) => unknown)(...args)),
  });
  // Doble mínimo del SDK: solo `beta.messages.stream(...).finalMessage()`.
  const client = { beta: { messages: { stream } } } as unknown as Anthropic;
  return { client, parse };
}

const jobRequest = buildJobDraftRequest({ brief: 'Junior React developer', language: 'es' });

interface ParseParams {
  model: string;
  max_tokens: number;
  system: { type: string; text: string; cache_control?: { type: string } }[];
  messages: { role: string; content: Record<string, unknown>[] }[];
  output_config: { effort: string; format: { type: string; schema: unknown } };
  betas?: string[];
  fallbacks?: unknown;
}

describe('AnthropicProvider', () => {
  it('uses structured output, cached system prompt, effort and server fallbacks', async () => {
    const { client, parse } = mockClient(() =>
      Promise.resolve({
        model: 'claude-opus-5-5',
        stop_reason: 'end_turn',
        parsed_output: DRAFT,
        usage,
      }),
    );
    const provider = new AnthropicProvider({ client });
    const signal = new AbortController().signal;
    const result = await provider.generateStructured(jobRequest, { signal });

    expect(result).toMatchObject({
      data: DRAFT,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      usage: { inputTokens: 125, outputTokens: 30 },
    });
    const [params, requestOptions] = parse.mock.calls[0] as [ParseParams, { signal: AbortSignal }];
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.max_tokens).toBe(16_000);
    expect(params.system).toEqual([
      { type: 'text', text: jobRequest.system, cache_control: { type: 'ephemeral' } },
    ]);
    expect(params.output_config.effort).toBe('low');
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(params.fallbacks).toBe('default');
    expect(params.messages[0]?.content).toEqual([{ type: 'text', text: jobRequest.user }]);
    expect(requestOptions.signal).toBe(signal);
  });

  it('sends the CV as a base64 document block before the text', async () => {
    const { client, parse } = mockClient(() =>
      Promise.resolve({
        model: 'claude-haiku-5-5',
        stop_reason: 'end_turn',
        parsed_output: null,
        usage,
      }),
    );
    const provider = new AnthropicProvider({ client, model: 'claude-haiku-5-5', effort: 'medium' });
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    await provider.generateStructured(buildCvProfileRequest({ pdf })).catch(() => undefined);
    const [params] = parse.mock.calls[0] as [ParseParams];
    expect(params.messages[0]?.content[0]).toEqual({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' },
    });
    // Haiku no admite fallbacks del servidor: no se envían.
    expect(params.betas).toBeUndefined();
    expect(params.fallbacks).toBeUndefined();
    expect(params.output_config.effort).toBe('medium');
  });

  it('uses the per-task model when one is set, and the main model otherwise', async () => {
    const { client, parse } = mockClient(() =>
      Promise.resolve({ model: 'x', stop_reason: 'end_turn', parsed_output: null, usage }),
    );
    const provider = new AnthropicProvider({
      client,
      model: 'claude-opus-5-5',
      taskModels: { job_draft: 'claude-haiku-5-5' },
    });
    await provider.generateStructured(jobRequest).catch(() => undefined);
    await provider
      .generateStructured(buildCvProfileRequest({ pdf: new Uint8Array([1]) }))
      .catch(() => undefined);
    const [first] = parse.mock.calls[0] as [ParseParams];
    const [second] = parse.mock.calls[1] as [ParseParams];
    expect(first.model).toBe('claude-haiku-5-5');
    // Los fallbacks del servidor se deciden por el modelo de ESTA llamada.
    expect(first.fallbacks).toBeUndefined();
    expect(second.model).toBe('claude-opus-5-5');
    expect(second.fallbacks).toBe('default');
  });

  it.each(['refusal', 'max_tokens'])('treats stop_reason %s as invalid_output', async (reason) => {
    const { client } = mockClient(() =>
      Promise.resolve({
        model: 'claude-opus-5-5',
        stop_reason: reason,
        parsed_output: null,
        usage,
      }),
    );
    const error = await rejectionOf<ProviderError>(
      new AnthropicProvider({ client }).generateStructured(jobRequest),
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind: 'invalid_output', usage: { inputTokens: 125 } });
  });

  it('keeps the tokens of a streamed answer that fails to parse (they are billed)', async () => {
    const stream = () => ({
      currentMessage: { usage: { input_tokens: 900, output_tokens: 31_000 } },
      finalMessage: () =>
        Promise.reject(new Anthropic.AnthropicError('Failed to parse structured output')),
    });
    const client = { beta: { messages: { stream } } } as unknown as Anthropic;
    const error = await rejectionOf<ProviderError>(
      new AnthropicProvider({ client }).generateStructured(jobRequest),
    );
    expect(error).toMatchObject({
      kind: 'invalid_output',
      usage: { inputTokens: 900, outputTokens: 31_000 },
    });
  });

  it('maps SDK errors to normalized kinds', () => {
    const headers = new Headers();
    const cases: [unknown, string][] = [
      [new Anthropic.RateLimitError(429, undefined, 'rl', headers), 'rate_limited'],
      [new Anthropic.PaymentRequiredError(402, undefined, 'pay', headers), 'rate_limited'],
      [new Anthropic.InternalServerError(500, undefined, 'boom', headers), 'unavailable'],
      [new Anthropic.BadRequestError(400, undefined, 'bad', headers), 'unavailable'],
      [new Anthropic.APIConnectionTimeoutError(), 'timeout'],
      [new Anthropic.APIUserAbortError(), 'timeout'],
      [new Anthropic.APIConnectionError({ message: 'net' }), 'unavailable'],
      [new Anthropic.AnthropicError('Failed to parse structured output'), 'invalid_output'],
      [new Error('other'), 'unavailable'],
    ];
    for (const [error, kind] of cases) {
      expect(mapAnthropicError(error).kind).toBe(kind);
    }
  });

  it('rethrows client failures as ProviderError without the original message', async () => {
    const { client } = mockClient(() =>
      Promise.reject(new Anthropic.RateLimitError(429, undefined, 'secret detail', new Headers())),
    );
    const error = await rejectionOf<ProviderError>(
      new AnthropicProvider({ client }).generateStructured(jobRequest),
    );
    expect(error.kind).toBe('rate_limited');
    expect(error.message).not.toContain('secret');
  });
});
