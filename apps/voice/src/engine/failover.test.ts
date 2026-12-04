import {
  BROWSER_SPEECH_TTS,
  CascadeVoiceProvider,
  RateLimitedError,
  type ChatStreamEvent,
  type ChatStreamRequest,
  type LlmChatProvider,
  type SttProvider,
} from '@hiremind/ai';
import { voiceCompleteRequestSchema, type VoiceRedeemDefense } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLOSE_PROVIDER,
  VoiceConnectionHandler,
  type ClientSocket,
} from '../gateway/connection-handler.js';
import {
  FakeEncoder,
  FakeInternalApi,
  FakeStore,
  FakeVoiceProvider,
  redeemResponse,
  VALID_TICKET,
} from '../gateway/fakes.test-utils.js';
import { CircuitBreaker } from './circuit-breaker.js';
import { enginesFromEnv } from './engines-from-env.js';
import { VoiceEngineSelector } from './engine-selector.js';

// Ningún test llama a Gemini, Groq ni Anthropic: todo son falsos.
const GROQ_KEY = 'gsk_live_secret_key_that_must_never_be_logged';
const CANDIDATE_TEXT = 'Mi DNI es 12345678 y trabajé en pagos.';

class FakeSocket implements ClientSocket {
  readonly sent: (string | Buffer)[] = [];
  closedWith: { code?: number | undefined; reason?: string | undefined } | undefined;
  send(data: string | Buffer): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
  }
  json(): Record<string, unknown>[] {
    return this.sent
      .filter((d): d is string => typeof d === 'string')
      .map((d) => JSON.parse(d) as Record<string, unknown>);
  }
  ofType(type: string): Record<string, unknown>[] {
    return this.json().filter((m) => m.type === type);
  }
}

class FakeStt implements SttProvider {
  readonly name = 'fake';
  readonly model = 'fake-whisper';
  calls = 0;
  results: (string | Error)[] = [];
  transcribe(): Promise<string> {
    this.calls++;
    const next = this.results.shift() ?? '';
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
}

class FakeLlm implements LlmChatProvider {
  readonly name = 'fake';
  readonly model = 'fake-chat';
  readonly requests: ChatStreamRequest[] = [];
  scripts: ChatStreamEvent[][] = [];
  async *stream(request: ChatStreamRequest): AsyncIterable<ChatStreamEvent> {
    this.requests.push({ ...request, messages: [...request.messages] });
    await Promise.resolve();
    for (const event of this.scripts.shift() ?? [{ type: 'text', delta: 'De acuerdo.' }]) {
      yield event;
    }
  }
}

const text = (delta: string): ChatStreamEvent => ({ type: 'text', delta });
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const FRAME = Buffer.alloc(1_280, 1); // 40 ms de PCM 16 kHz
const settle = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

const CODE_DEFENSE: VoiceRedeemDefense = {
  mode: 'code',
  questions: [
    { id: 'q2', anchor: { kind: 'code', path: 'src/routes/tasks.ts', startLine: 10, endLine: 20 } },
  ],
  files: [{ path: 'src/routes/tasks.ts', lines: 80 }],
  refs: [],
};

describe('CircuitBreaker', () => {
  it('opens after repeated failures, then lets a single trial through', () => {
    let now = 0;
    const breaker = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 1_000, now: () => now });
    breaker.recordFailure('failure');
    breaker.recordFailure('failure');
    expect(breaker.state).toBe('closed');
    breaker.recordFailure('failure');
    expect(breaker.state).toBe('open');
    expect(breaker.tryAcquire()).toBe(false);
    now = 1_000;
    expect(breaker.state).toBe('half_open');
    expect(breaker.tryAcquire()).toBe(true);
    expect(breaker.tryAcquire()).toBe(false); // un solo intento de prueba
    breaker.recordSuccess();
    expect(breaker.state).toBe('closed');
  });

  it('opens immediately on quota (429) with a longer cooldown', () => {
    let now = 0;
    const breaker = new CircuitBreaker({ quotaCooldownMs: 10_000, now: () => now });
    breaker.recordFailure('quota');
    expect(breaker.state).toBe('open');
    now = 9_999;
    expect(breaker.tryAcquire()).toBe(false);
    now = 10_000;
    expect(breaker.tryAcquire()).toBe(true);
    breaker.recordFailure('failure'); // falla la prueba: vuelve a abrir
    expect(breaker.state).toBe('open');
  });

  it('forgets failures outside the window', () => {
    let now = 0;
    const breaker = new CircuitBreaker({ failureThreshold: 2, windowMs: 100, now: () => now });
    breaker.recordFailure('failure');
    now = 200;
    breaker.recordFailure('failure');
    expect(breaker.state).toBe('closed');
  });
});

describe('VoiceEngineSelector', () => {
  it('falls back to the next engine when the first fails to connect, and skips open circuits', async () => {
    const gemini = new FakeVoiceProvider();
    gemini.failConnect = true;
    const cascade = new CascadeVoiceProvider({
      stt: new FakeStt(),
      llm: new FakeLlm(),
      tts: BROWSER_SPEECH_TTS,
    });
    const logs: string[] = [];
    const selector = new VoiceEngineSelector(
      [
        { provider: gemini, breaker: new CircuitBreaker({ failureThreshold: 2 }) },
        { provider: cascade, breaker: new CircuitBreaker() },
      ],
      { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
    );
    const options = { language: 'es' as const, systemInstruction: 'SECRET PROMPT' };
    expect((await selector.connect(options, () => undefined)).provider).toBe(cascade);
    expect((await selector.connect(options, () => undefined)).provider).toBe(cascade);
    // Dos fallos: el circuito de Gemini está abierto y ya ni se intenta.
    gemini.failConnect = false;
    expect((await selector.connect(options, () => undefined)).provider).toBe(cascade);
    expect(gemini.lastOptions).toBeUndefined();
    expect(logs.some((l) => l.includes('gemini-live skipped breaker=open'))).toBe(true);
    expect(logs.join('\n')).not.toContain('SECRET PROMPT');
  });

  it('throws when no engine can connect', async () => {
    const gemini = new FakeVoiceProvider();
    gemini.failConnect = true;
    const selector = VoiceEngineSelector.single(gemini);
    await expect(
      selector.connect({ language: 'en', systemInstruction: 'P' }, () => undefined),
    ).rejects.toThrow('No voice engine available');
  });
});

describe('enginesFromEnv', () => {
  const env = {
    GEMINI_API_KEY: 'g'.repeat(32),
    GEMINI_LIVE_MODEL: 'gemini-live-test',
    GEMINI_VAD_SILENCE_MS: undefined,
    GROQ_STT_MODEL: 'whisper-large-v3-turbo',
    GROQ_CHAT_MODEL: 'openai/gpt-oss-120b',
    VOICE_ENGINE_ORDER: ['gemini', 'cascade'] as ('gemini' | 'cascade')[],
  };

  it('disables the cascade without GROQ_API_KEY, with a clear log line and no crash', () => {
    const logs: string[] = [];
    const selector = enginesFromEnv(
      { ...env, GROQ_API_KEY: undefined },
      { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
    );
    expect(selector.engines.map((e) => e.provider.name)).toEqual(['gemini-live']);
    expect(logs).toContain(
      'voice cascade disabled: GROQ_API_KEY is not set (only Gemini Live is used)',
    );
  });

  it('builds the cascade in the configured order and never logs the key', () => {
    const logs: string[] = [];
    const selector = enginesFromEnv(
      { ...env, GROQ_API_KEY: GROQ_KEY, VOICE_ENGINE_ORDER: ['cascade', 'gemini'] },
      { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
    );
    expect(selector.engines.map((e) => e.provider.name)).toEqual(['cascade', 'gemini-live']);
    expect(selector.engines[0]?.provider.model).toBe(
      'whisper-large-v3-turbo+openai/gpt-oss-120b+browser-speech-synthesis',
    );
    expect(logs.join('\n')).not.toContain(GROQ_KEY);
  });

  it('falls back to Gemini when the order leaves nothing available', () => {
    const selector = enginesFromEnv(
      { ...env, GROQ_API_KEY: undefined, VOICE_ENGINE_ORDER: ['cascade'] },
      { log: () => undefined, warn: () => undefined },
    );
    expect(selector.engines.map((e) => e.provider.name)).toEqual(['gemini-live']);
  });
});

describe('VoiceConnectionHandler with failover (Gemini -> cascade)', () => {
  let socket: FakeSocket;
  let api: FakeInternalApi;
  let gemini: FakeVoiceProvider;
  let stt: FakeStt;
  let llm: FakeLlm;
  let cascade: CascadeVoiceProvider;
  let logs: string[];
  let handler: VoiceConnectionHandler;

  beforeEach(() => {
    socket = new FakeSocket();
    api = new FakeInternalApi();
    gemini = new FakeVoiceProvider();
    stt = new FakeStt();
    llm = new FakeLlm();
    cascade = new CascadeVoiceProvider({
      stt,
      llm,
      tts: BROWSER_SPEECH_TTS,
      backoff: { sleep: () => Promise.resolve() },
      toolResponseTimeoutMs: 500,
    });
    logs = [];
    handler = new VoiceConnectionHandler(
      socket,
      {
        engines: new VoiceEngineSelector(
          [
            { provider: gemini, breaker: new CircuitBreaker() },
            { provider: cascade, breaker: new CircuitBreaker() },
          ],
          { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
        ),
        internalApi: api,
        encoder: new FakeEncoder(),
        store: new FakeStore(),
        logger: { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
      },
      { maxSessionSeconds: 900, turnDetection: 'provider', farewellGraceMs: 200 },
    );
  });

  afterEach(async () => {
    await handler.onMessage(json({ type: 'finish' }), false);
    await handler.done;
  });

  const start = () => handler.onMessage(json({ type: 'start', ticket: VALID_TICKET }), false);
  const candidateTurn = async () => {
    await handler.onMessage(json({ type: 'vad', event: 'start' }), false);
    for (let i = 0; i < 25; i++) await handler.onMessage(FRAME, true); // 1 s
    await handler.onMessage(json({ type: 'vad', event: 'end' }), false);
  };
  const report = async () => {
    await handler.onMessage(json({ type: 'finish' }), false);
    await handler.done;
    const entry = api.completed[0];
    if (!entry) throw new Error('no report');
    expect(voiceCompleteRequestSchema.safeParse(entry.report).success).toBe(true);
    return entry.report;
  };

  it('Gemini connect failure at session start: the round starts on the cascade', async () => {
    gemini.failConnect = true;
    await start();
    expect(socket.json()[0]).toEqual({
      type: 'engine',
      name: 'cascade',
      tts: 'browser',
      clientTurns: true,
    });
    expect(socket.json()[1]).toMatchObject({ type: 'ready' });
    await settle();
    // El saludo llega como frases para el navegador y como subtítulos.
    expect(socket.ofType('speak')).toEqual([{ type: 'speak', text: 'De acuerdo.' }]);
    expect(socket.ofType('transcript').at(-1)).toMatchObject({ speaker: 'interviewer' });
    expect(llm.requests[0]?.messages[0]).toEqual({ role: 'system', content: 'SECRET PROMPT' });
    expect((await report()).provider).toBe('cascade');
  });

  it('Gemini 429 mid-round: switches to the cascade keeping the transcript (continuity)', async () => {
    await start();
    gemini.fire({
      type: 'transcript',
      speaker: 'interviewer',
      text: 'Cuéntame de ti.',
      finished: true,
    });
    gemini.fire({ type: 'turn_complete' });
    gemini.fire({ type: 'transcript', speaker: 'candidate', text: 'Soy backend.', finished: true });
    // Gemini avisa cuota agotada y luego cierra: un solo cambio de motor.
    gemini.fire({ type: 'error', kind: 'quota_exceeded' });
    gemini.fire({ type: 'closed', reason: 'provider_closed' });
    await settle();

    expect(gemini.closed).toBe(true);
    expect(socket.ofType('error')).toEqual([]);
    expect(socket.ofType('engine').map((m) => m.name)).toEqual(['gemini-live', 'cascade']);
    // El motor nuevo recibe la conversación previa y la nota de retomar.
    const first = llm.requests[0];
    expect(first?.messages.slice(1, 3)).toEqual([
      { role: 'assistant', content: 'Cuéntame de ti.' },
      { role: 'user', content: 'Soy backend.' },
    ]);
    expect(first?.messages.at(-1)).toMatchObject({ role: 'user' });
    expect(String(first?.messages.at(-1)?.content)).toContain('interrupted');

    // El candidato sigue hablando por la cascada.
    stt.results = ['Lideré la migración de pagos.'];
    llm.scripts = [[text('¿Qué salió mal?')]];
    await candidateTurn();
    await settle();

    // Gemini ya no recibe nada aunque emita tarde.
    gemini.fire({ type: 'transcript', speaker: 'interviewer', text: 'fantasma', finished: true });
    const final = await report();
    expect(final.provider).toBe('cascade');
    expect(final.model).toBe('fake-live>fake-whisper+fake-chat+browser-speech-synthesis');
    expect(final.segments.map((s) => [s.speaker, s.text])).toEqual([
      ['interviewer', 'Cuéntame de ti.'],
      ['candidate', 'Soy backend.'],
      ['interviewer', 'De acuerdo.'],
      ['candidate', 'Lideré la migración de pagos.'],
      ['interviewer', '¿Qué salió mal?'],
    ]);
    // Tiempos crecientes en un solo reloj de sesión.
    const starts = final.segments.map((s) => s.startMs);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(logs.some((l) => l.includes('engine failover from=gemini-live to=cascade'))).toBe(true);
  });

  it('cascade STT 429: retries with backoff, then a controlled quota error ends the round', async () => {
    gemini.failConnect = true;
    await start();
    await settle();
    stt.results = [
      new RateLimitedError(undefined),
      new RateLimitedError(undefined),
      new RateLimitedError(undefined),
    ];
    await candidateTurn();
    await settle();
    expect(stt.calls).toBe(3);
    // Gemini falló una vez al conectar (circuito aún cerrado): el gateway lo reintenta, vuelve
    // a fallar y la ronda termina con un aviso controlado de cuota.
    expect(socket.ofType('error')).toEqual([
      { type: 'error', code: 'quota_exceeded', message: 'Voice quota exhausted' },
    ]);
    expect(socket.closedWith?.code).toBe(CLOSE_PROVIDER);
    await handler.done;
    expect(api.completed[0]?.report.endReason).toBe('provider_error');
  });

  it('defense through the cascade: show_code goes through the session whitelist', async () => {
    api.response = redeemResponse({ roundType: 'DEFENSE', defense: CODE_DEFENSE });
    gemini.failConnect = true;
    llm.scripts = [
      [
        {
          type: 'tool_call',
          call: {
            id: 'bad',
            name: 'show_code',
            arguments: JSON.stringify({ questionId: 'q2', path: '.env', startLine: 1, endLine: 2 }),
          },
        },
        {
          type: 'tool_call',
          call: {
            id: 'good',
            name: 'show_code',
            arguments: JSON.stringify({
              questionId: 'q2',
              path: 'src/routes/tasks.ts',
              startLine: 12,
              endLine: 15,
            }),
          },
        },
      ],
      [text('¿Por qué validas aquí?')],
    ];
    await start();
    await settle(30);

    expect(llm.requests[0]?.tools.map((t) => t.name)).toEqual(['end_interview', 'show_code']);
    // Solo el resaltado válido llega al navegador.
    expect(socket.ofType('show_code')).toEqual([
      expect.objectContaining({ path: 'src/routes/tasks.ts', startLine: 12, endLine: 15 }),
    ]);
    // El modelo recibe el rechazo del inválido y el ok del válido, y luego habla.
    const second = llm.requests[1];
    const toolMessages = second?.messages.filter((m) => m.role === 'tool') ?? [];
    expect(toolMessages.map((m) => [m.toolCallId, JSON.parse(m.content) as unknown])).toEqual([
      ['bad', { error: expect.any(String) as string }],
      ['good', { output: 'ok' }],
    ]);
    expect(socket.ofType('speak')).toEqual([{ type: 'speak', text: '¿Por qué validas aquí?' }]);
    const final = await report();
    expect(final.highlights).toHaveLength(1);
  });

  it('end_interview through the cascade closes the round after the browser finishes speaking', async () => {
    gemini.failConnect = true;
    llm.scripts = [
      [
        text('Gracias, hasta pronto.'),
        { type: 'tool_call', call: { id: 'e', name: 'end_interview', arguments: '{}' } },
      ],
    ];
    await start();
    await settle(20);
    expect(socket.ofType('state').at(-1)).toEqual({ type: 'state', value: 'speaking' });
    await handler.onMessage(json({ type: 'playback', event: 'end' }), false);
    await settle(30); // tras el aviso del navegador: farewell grace + margen
    await settle(800);
    await handler.done;
    expect(api.completed[0]?.report.endReason).toBe('completed');
  });

  it('browser playback end puts the avatar back to listening', async () => {
    gemini.failConnect = true;
    await start();
    await settle();
    expect(socket.ofType('state').at(-1)).toEqual({ type: 'state', value: 'speaking' });
    await handler.onMessage(json({ type: 'playback', event: 'end' }), false);
    expect(socket.ofType('state').at(-1)).toEqual({ type: 'state', value: 'listening' });
  });

  it('never logs secrets, the prompt or what the candidate said', async () => {
    await start();
    gemini.fire({ type: 'transcript', speaker: 'candidate', text: CANDIDATE_TEXT, finished: true });
    gemini.fire({ type: 'error', kind: 'quota_exceeded' });
    await settle();
    stt.results = [CANDIDATE_TEXT];
    await candidateTurn();
    await settle();
    await report();
    const all = logs.join('\n');
    expect(all).not.toContain('SECRET PROMPT');
    expect(all).not.toContain(CANDIDATE_TEXT);
    expect(all).not.toContain(VALID_TICKET);
    expect(all).not.toContain(GROQ_KEY);
    expect(all).toContain('failover');
  });
});
