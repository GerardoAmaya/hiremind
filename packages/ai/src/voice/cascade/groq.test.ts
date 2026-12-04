import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../../llm/provider-error.js';
import {
  GroqChatLlm,
  GroqWhisperStt,
  reasoningParams,
  sseData,
  toOpenAiMessages,
  type FetchLike,
} from './groq.js';
import { RateLimitedError, withBackoff } from './retry.js';
import type { ChatStreamEvent } from './types.js';

// Nunca se llama a Groq: todas las respuestas son falsas.
const API_KEY = 'gsk_super_secret_value_1234567890';

function sse(lines: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      // Partido en trozos arbitrarios para probar el armado de líneas.
      const text = lines.map((l) => `data: ${l}\n\n`).join('');
      for (let i = 0; i < text.length; i += 7)
        controller.enqueue(encoder.encode(text.slice(i, i + 7)));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

async function collect(iterable: AsyncIterable<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error,
  );
}

describe('GroqWhisperStt', () => {
  it('posts a WAV with the model and language and returns the trimmed text', async () => {
    const fetch = vi.fn<FetchLike>(() =>
      Promise.resolve(Response.json({ text: '  Hola, soy Ana.  ' })),
    );
    const stt = new GroqWhisperStt({ apiKey: API_KEY, model: 'whisper-large-v3-turbo', fetch });
    const text = await stt.transcribe(Buffer.alloc(3200), { language: 'es' });

    expect(text).toBe('Hola, soy Ana.');
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${API_KEY}`);
    const form = init?.body as FormData;
    expect(form.get('model')).toBe('whisper-large-v3-turbo');
    expect(form.get('language')).toBe('es');
    const file = form.get('file') as Blob;
    expect(file.type).toBe('audio/wav');
    expect(file.size).toBe(3200 + 44);
  });

  it('maps 429 to a rate-limit error with Retry-After, and never echoes the key or body', async () => {
    const fetch = vi.fn<FetchLike>(() =>
      Promise.resolve(
        new Response(`{"error":"rate limit for key ${API_KEY}"}`, {
          status: 429,
          headers: { 'retry-after': '2' },
        }),
      ),
    );
    const stt = new GroqWhisperStt({ apiKey: API_KEY, model: 'm', fetch });
    const error = await errorOf(stt.transcribe(Buffer.alloc(3200), { language: 'en' }));
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).retryAfterMs).toBe(2000);
    expect((error as Error).message).not.toContain(API_KEY);
  });

  it('maps 5xx and network failures to unavailable, and bad JSON to invalid_output', async () => {
    const down = new GroqWhisperStt({
      apiKey: API_KEY,
      model: 'm',
      fetch: () => Promise.resolve(new Response('oops', { status: 503 })),
    });
    expect(
      ((await errorOf(down.transcribe(Buffer.alloc(2), { language: 'en' }))) as ProviderError).kind,
    ).toBe('unavailable');

    const offline = new GroqWhisperStt({
      apiKey: API_KEY,
      model: 'm',
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    expect(
      ((await errorOf(offline.transcribe(Buffer.alloc(2), { language: 'en' }))) as ProviderError)
        .kind,
    ).toBe('unavailable');

    const weird = new GroqWhisperStt({
      apiKey: API_KEY,
      model: 'm',
      fetch: () => Promise.resolve(Response.json({ nope: true })),
    });
    expect(
      ((await errorOf(weird.transcribe(Buffer.alloc(2), { language: 'en' }))) as ProviderError)
        .kind,
    ).toBe('invalid_output');
  });
});

describe('GroqChatLlm', () => {
  it('streams text deltas and assembles tool calls split across chunks', async () => {
    const fetch = vi.fn<FetchLike>(() =>
      Promise.resolve(
        sse([
          JSON.stringify({ choices: [{ delta: { content: 'Mira ' } }] }),
          JSON.stringify({ choices: [{ delta: { content: 'esto.' } }] }),
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_1',
                      function: { name: 'show_code', arguments: '{"path":' },
                    },
                  ],
                },
              },
            ],
          }),
          JSON.stringify({
            choices: [
              { delta: { tool_calls: [{ index: 0, function: { arguments: '"a.ts"}' } }] } },
            ],
          }),
          '[DONE]',
        ]),
      ),
    );
    const llm = new GroqChatLlm({ apiKey: API_KEY, model: 'openai/gpt-oss-120b', fetch });
    const events = await collect(
      llm.stream({
        messages: [
          { role: 'system', content: 'S' },
          { role: 'user', content: 'U' },
        ],
        tools: [{ name: 'show_code', description: 'd', parameters: { type: 'object' } }],
        maxTokens: 100,
      }),
    );
    expect(events).toEqual([
      { type: 'text', delta: 'Mira ' },
      { type: 'text', delta: 'esto.' },
      {
        type: 'tool_call',
        call: { id: 'call_1', name: 'show_code', arguments: '{"path":"a.ts"}' },
      },
    ]);
    const body = JSON.parse(fetch.mock.calls[0]?.[1].body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'openai/gpt-oss-120b',
      stream: true,
      max_completion_tokens: 100,
      tool_choice: 'auto',
      reasoning_effort: 'low',
    });
  });

  it('maps HTTP 429 to a retryable rate-limit error', async () => {
    const llm = new GroqChatLlm({
      apiKey: API_KEY,
      model: 'm',
      fetch: () => Promise.resolve(new Response('', { status: 429 })),
    });
    const error = await errorOf(collect(llm.stream({ messages: [], tools: [], maxTokens: 10 })));
    expect(error).toBeInstanceOf(RateLimitedError);
  });

  it('treats an in-stream error object as unavailable', async () => {
    const llm = new GroqChatLlm({
      apiKey: API_KEY,
      model: 'm',
      fetch: () => Promise.resolve(sse([JSON.stringify({ error: { message: 'boom' } })])),
    });
    const error = await errorOf(collect(llm.stream({ messages: [], tools: [], maxTokens: 10 })));
    expect((error as ProviderError).kind).toBe('unavailable');
  });

  it('converts history to the OpenAI format, tool calls included', () => {
    expect(
      toOpenAiMessages([
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c', name: 'end_interview', arguments: '{}' }],
        },
        { role: 'tool', toolCallId: 'c', name: 'end_interview', content: '{"output":"ok"}' },
      ]),
    ).toEqual([
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'c', type: 'function', function: { name: 'end_interview', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'c', name: 'end_interview', content: '{"output":"ok"}' },
    ]);
    expect(reasoningParams('llama-x')).toEqual({});
  });

  it('reads SSE lines split across chunks', async () => {
    const out: string[] = [];
    for await (const data of sseData(sse(['a', 'b']).body as ReadableStream<Uint8Array>))
      out.push(data);
    expect(out).toEqual(['a', 'b']);
  });
});

describe('withBackoff', () => {
  it('retries 429 with growing waits (honouring Retry-After) and then gives up', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const error = await errorOf(
      withBackoff(
        () => {
          calls++;
          return Promise.reject(new RateLimitedError(calls === 1 ? 3_000 : undefined));
        },
        {
          retries: 2,
          baseMs: 100,
          maxMs: 2_000,
          random: () => 0.5,
          sleep: (ms) => {
            sleeps.push(ms);
            return Promise.resolve();
          },
        },
      ),
    );
    expect(calls).toBe(3);
    // Retry-After de 3 s acotado por maxMs; luego 100 * 2^1.
    expect(sleeps).toEqual([2_000, 200]);
    expect((error as ProviderError).kind).toBe('rate_limited');
  });

  it('does not retry invalid output or when vetoed', async () => {
    let calls = 0;
    await errorOf(
      withBackoff(() => {
        calls++;
        return Promise.reject(new ProviderError('invalid_output'));
      }),
    );
    expect(calls).toBe(1);
    calls = 0;
    await errorOf(
      withBackoff(
        () => {
          calls++;
          return Promise.reject(new ProviderError('unavailable'));
        },
        { shouldRetry: () => false },
      ),
    );
    expect(calls).toBe(1);
  });
});
