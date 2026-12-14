import { DEMO_LIVE_ROUND_SECONDS, voiceCompleteRequestSchema } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceEngineSelector } from '../engine/engine-selector.js';
import { InternalApiError } from '../internal-api/internal-api.client.js';
import {
  CLOSE_BAD_MESSAGE,
  CLOSE_NORMAL,
  CLOSE_PROVIDER,
  CLOSE_TIMEOUT,
  CLOSE_UNAUTHORIZED,
  nextTimeMark,
  VoiceConnectionHandler,
  type ClientSocket,
} from './connection-handler.js';
import {
  FakeEncoder,
  FakeInternalApi,
  FakeStore,
  FakeVoiceProvider,
  redeemResponse,
  VALID_TICKET,
} from './fakes.test-utils.js';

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
  states(): unknown[] {
    return this.ofType('state').map((m) => m.value);
  }
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value));
// 40 ms a 16 kHz
const FRAME_MS = 40;
const frame = (amplitude: number) => {
  const buf = Buffer.alloc(640 * 2);
  for (let i = 0; i < 640; i++) buf.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, i * 2);
  return buf;
};
const VOICE = frame(8000);
const SILENCE = frame(0);
// 100 ms de audio del entrevistador a 24 kHz
const interviewerChunk = () => Buffer.alloc(2400 * 2, 1);

describe('VoiceConnectionHandler', () => {
  let socket: FakeSocket;
  let provider: FakeVoiceProvider;
  let api: FakeInternalApi;
  let encoder: FakeEncoder;
  let store: FakeStore;
  let logs: string[];
  let handler: VoiceConnectionHandler;

  const create = (
    maxSessionSeconds = 1260,
    extra: Partial<ConstructorParameters<typeof VoiceConnectionHandler>[2]> = {},
  ) => {
    handler = new VoiceConnectionHandler(
      socket,
      {
        engines: VoiceEngineSelector.single(provider),
        internalApi: api,
        encoder,
        store,
        logger: { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
      },
      { maxSessionSeconds, ...extra },
    );
  };
  const start = async () => {
    await handler.onMessage(json({ type: 'start', ticket: VALID_TICKET }), false);
  };
  const finished = async () => {
    await handler.done;
    expect(api.completed).toHaveLength(1);
    const [entry] = api.completed;
    if (!entry) throw new Error('no report');
    // El reporte siempre cumple el contrato.
    expect(voiceCompleteRequestSchema.safeParse(entry.report).success).toBe(true);
    return entry;
  };
  /** Habla del candidato: `voicedMs` de voz y luego silencio suficiente para el fin de habla. */
  const candidateSpeaks = async (voicedMs: number, silenceMs = 400) => {
    for (let t = 0; t < voicedMs; t += FRAME_MS) {
      vi.advanceTimersByTime(FRAME_MS);
      await handler.onMessage(VOICE, true);
    }
    for (let t = 0; t < silenceMs; t += FRAME_MS) {
      vi.advanceTimersByTime(FRAME_MS);
      await handler.onMessage(SILENCE, true);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    socket = new FakeSocket();
    provider = new FakeVoiceProvider();
    api = new FakeInternalApi();
    encoder = new FakeEncoder();
    store = new FakeStore();
    logs = [];
    create();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('ticket flow', () => {
    it('refuses a second live demo round with session_limit (F8)', async () => {
      api.redeemError = new InternalApiError('status', 409);
      await start();
      expect(socket.ofType('error')).toEqual([expect.objectContaining({ code: 'session_limit' })]);
      expect(socket.closedWith?.code).toBe(CLOSE_UNAUTHORIZED);
      expect(provider.lastOptions).toBeUndefined();
      expect(api.completed).toHaveLength(0);
    });

    it('requires start {ticket} as the first message', async () => {
      await handler.onMessage(json({ type: 'stop' }), false);
      expect(socket.ofType('error')).toEqual([expect.objectContaining({ code: 'bad_message' })]);
      expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
      expect(api.redeemed).toHaveLength(0);
    });

    it('rejects the POC start {language} message and extra fields', async () => {
      await handler.onMessage(json({ type: 'start', language: 'es' }), false);
      expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
      socket = new FakeSocket();
      create();
      await handler.onMessage(
        json({ type: 'start', ticket: VALID_TICKET, systemPrompt: 'x' }),
        false,
      );
      expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
      expect(api.redeemed).toHaveLength(0);
    });

    it('rejects invalid JSON', async () => {
      await handler.onMessage(Buffer.from('{nope'), false);
      expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
    });

    it('closes if no start arrives in time', () => {
      vi.advanceTimersByTime(10_000);
      expect(socket.ofType('error')).toEqual([expect.objectContaining({ code: 'bad_message' })]);
      expect(socket.closedWith?.code).toBe(CLOSE_TIMEOUT);
    });

    it('replies unauthorized and closes with 4401 when the API rejects the ticket', async () => {
      await handler.onMessage(json({ type: 'start', ticket: 'x'.repeat(40) }), false);
      expect(socket.ofType('error')).toEqual([
        { type: 'error', code: 'unauthorized', message: 'Invalid or expired ticket' },
      ]);
      expect(socket.closedWith?.code).toBe(CLOSE_UNAUTHORIZED);
      expect(provider.lastOptions).toBeUndefined();
      await handler.done;
      expect(api.completed).toHaveLength(0);
    });

    it('fails closed when redeem fails for other reasons (no report: no session)', async () => {
      api.redeemError = new InternalApiError('invalid_response');
      await start();
      expect(socket.ofType('error')).toEqual([
        expect.objectContaining({ code: 'provider_unavailable' }),
      ]);
      expect(socket.closedWith?.code).toBe(CLOSE_PROVIDER);
      expect(api.completed).toHaveLength(0);
    });

    it('connects the provider with the redeemed prompt, voice, language and end tool', async () => {
      await start();
      expect(provider.lastOptions).toEqual({
        language: 'es',
        systemInstruction: 'SECRET PROMPT',
        voiceName: 'Kore',
        tools: [{ name: 'end_interview', description: expect.any(String) as string }],
        transcription: { input: true, output: true },
        turnDetection: 'provider',
      });
      expect(socket.json()[0]).toEqual({
        type: 'engine',
        name: 'gemini-live',
        tts: 'server',
        clientTurns: false,
      });
      expect(socket.json()[1]).toEqual({
        type: 'ready',
        sessionId: redeemResponse().voiceSessionId,
        language: 'es',
        remainingSeconds: 1200,
      });
      // Arranque: nota invisible que hace saludar al entrevistador.
      expect(provider.texts).toEqual([
        { text: expect.stringContaining('joined') as string, respond: true },
      ]);
    });

    it('a TECHNICAL round (technical interview mode) gets only the end tool and its long limit', async () => {
      create(1740);
      api.response = redeemResponse({ roundType: 'TECHNICAL', maxSeconds: 28 * 60 });
      await start();
      expect(provider.lastOptions?.tools).toEqual([
        { name: 'end_interview', description: expect.any(String) as string },
      ]);
      expect(provider.lastOptions?.transcription).toEqual({ input: true, output: true });
      expect(socket.ofType('ready')[0]?.remainingSeconds).toBe(28 * 60);
    });

    it('caps the limit with VOICE_MAX_SESSION_SECONDS', async () => {
      create(600);
      await start();
      expect(socket.ofType('ready')[0]?.remainingSeconds).toBe(600);
    });

    it('tells a resumed session to continue', async () => {
      api.response = redeemResponse({ resumed: true });
      await start();
      expect(provider.texts[0]?.text).toContain('reconnected');
    });

    it('rejects a second start', async () => {
      await start();
      await start();
      expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
      expect(provider.closed).toBe(true);
      expect((await finished()).report.endReason).toBe('disconnected');
    });

    it('never logs the ticket, the prompt or transcript text', async () => {
      await start();
      provider.fire({
        type: 'transcript',
        speaker: 'candidate',
        text: 'mi salario',
        finished: false,
      });
      await handler.onMessage(json({ type: 'finish' }), false);
      await finished();
      const all = logs.join('\n');
      expect(all).not.toContain(VALID_TICKET);
      expect(all).not.toContain('SECRET PROMPT');
      expect(all).not.toContain('salario');
    });
  });

  describe('audio', () => {
    it('drops audio before ready and forwards it afterwards', async () => {
      await handler.onMessage(VOICE, true);
      expect(provider.received).toHaveLength(0);
      await start();
      await handler.onMessage(VOICE, true);
      expect(provider.received).toHaveLength(1);
    });

    it('closes on malformed audio frames and reports a disconnection', async () => {
      await start();
      await handler.onMessage(Buffer.alloc(321), true);
      expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
      expect((await finished()).report.endReason).toBe('disconnected');
    });

    it('relays interviewer audio as binary frames', async () => {
      await start();
      const pcm = interviewerChunk();
      provider.fire({ type: 'audio', pcm24k: pcm });
      expect(socket.sent).toContain(pcm);
    });

    it('stop only ends the microphone stream', async () => {
      await start();
      await handler.onMessage(json({ type: 'stop' }), false);
      expect(provider.audioEnded).toBe(true);
      expect(socket.closedWith).toBeUndefined();
    });
  });

  describe('subtitles and state', () => {
    it('aggregates turns with increasing turnIds, partials and finals', async () => {
      await start();
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      provider.fire({ type: 'transcript', speaker: 'interviewer', text: 'Hola,', finished: false });
      provider.fire({
        type: 'transcript',
        speaker: 'interviewer',
        text: ' bienvenido.',
        finished: false,
      });
      provider.fire({ type: 'turn_complete' });

      await candidateSpeaks(400);
      provider.fire({
        type: 'transcript',
        speaker: 'candidate',
        text: 'Gracias.',
        finished: false,
      });
      vi.advanceTimersByTime(300);
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      // fragmento tardío del candidato dentro del margen
      provider.fire({
        type: 'transcript',
        speaker: 'candidate',
        text: ' Un gusto.',
        finished: false,
      });
      provider.fire({
        type: 'transcript',
        speaker: 'interviewer',
        text: 'Cuéntame',
        finished: false,
      });
      vi.advanceTimersByTime(1_000);

      const transcripts = socket.ofType('transcript');
      expect(transcripts).toEqual([
        { type: 'transcript', speaker: 'interviewer', text: 'Hola,', turnId: 0, final: false },
        {
          type: 'transcript',
          speaker: 'interviewer',
          text: 'Hola, bienvenido.',
          turnId: 0,
          final: false,
        },
        {
          type: 'transcript',
          speaker: 'interviewer',
          text: 'Hola, bienvenido.',
          turnId: 0,
          final: true,
        },
        { type: 'transcript', speaker: 'candidate', text: 'Gracias.', turnId: 1, final: false },
        {
          type: 'transcript',
          speaker: 'candidate',
          text: 'Gracias. Un gusto.',
          turnId: 1,
          final: false,
        },
        { type: 'transcript', speaker: 'interviewer', text: 'Cuéntame', turnId: 2, final: false },
        {
          type: 'transcript',
          speaker: 'candidate',
          text: 'Gracias. Un gusto.',
          turnId: 1,
          final: true,
        },
      ]);
      expect(socket.ofType('turn_complete')).toHaveLength(1);

      await handler.onMessage(json({ type: 'finish' }), false);
      const { report } = await finished();
      expect(report.segments.map((s) => [s.speaker, s.text])).toEqual([
        ['interviewer', 'Hola, bienvenido.'],
        ['candidate', 'Gracias. Un gusto.'],
        ['interviewer', 'Cuéntame'],
      ]);
      // El turno abierto al cerrar se envía como final.
      expect(socket.ofType('transcript').at(-1)).toMatchObject({ turnId: 2, final: true });
      for (const s of report.segments) expect(s.endMs).toBeGreaterThanOrEqual(s.startMs);
    });

    it('moves thinking -> speaking -> listening -> thinking -> speaking', async () => {
      await start();
      expect(socket.states()).toEqual(['thinking']);
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() }); // 100 ms de audio
      expect(socket.states()).toEqual(['thinking', 'speaking']);
      provider.fire({ type: 'turn_complete' });
      // escucha cuando termina de sonar el audio pendiente
      expect(socket.states()).toEqual(['thinking', 'speaking']);
      vi.advanceTimersByTime(100);
      expect(socket.states()).toEqual(['thinking', 'speaking', 'listening']);
      await candidateSpeaks(400);
      expect(socket.states().at(-1)).toBe('thinking');
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      expect(socket.states().at(-1)).toBe('speaking');
    });

    it('on interruption relays it, closes the interviewer turn and listens', async () => {
      await start();
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      provider.fire({
        type: 'transcript',
        speaker: 'interviewer',
        text: 'Mi pregunta',
        finished: false,
      });
      provider.fire({ type: 'interrupted' });
      expect(socket.ofType('interrupted')).toHaveLength(1);
      expect(socket.ofType('transcript').at(-1)).toMatchObject({ final: true, turnId: 0 });
      expect(socket.states().at(-1)).toBe('listening');
    });
  });

  describe('latency', () => {
    it('measures from the candidate end of speech to the first interviewer audio', async () => {
      await start();
      await candidateSpeaks(600, 400); // speech_end a los 600 ms; ahora 1000 ms
      vi.advanceTimersByTime(300);
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      provider.fire({ type: 'turn_complete' });
      await candidateSpeaks(400, 0); // sin silencio: el entrevistador responde antes del hangover
      vi.advanceTimersByTime(200);
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      await handler.onMessage(json({ type: 'finish' }), false);
      const { report } = await finished();
      expect(report.latency).toEqual({ p50Ms: 200, p95Ms: 700, samples: 2 });
    });

    it('does not count the greeting (no candidate speech)', async () => {
      await start();
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      await handler.onMessage(json({ type: 'finish' }), false);
      expect((await finished()).report.latency.samples).toBe(0);
    });
  });

  describe('timer', () => {
    it('sends time every 15 s, every 5 s in the last minute, nudges at 90 s and ends at 0', async () => {
      api.response = redeemResponse({ maxSeconds: 120 });
      await start();
      vi.advanceTimersByTime(15_000);
      expect(socket.ofType('time')).toEqual([{ type: 'time', remainingSeconds: 105 }]);
      expect(provider.texts).toHaveLength(1);
      vi.advanceTimersByTime(15_000);
      expect(provider.texts[1]).toEqual({
        text: expect.stringContaining('end_interview') as string,
        respond: false,
      });
      vi.advanceTimersByTime(30_000);
      expect(socket.ofType('time').map((m) => m.remainingSeconds)).toEqual([105, 90, 75, 60]);
      vi.advanceTimersByTime(10_000);
      expect(socket.ofType('time').map((m) => m.remainingSeconds)).toEqual([
        105, 90, 75, 60, 55, 50,
      ]);
      expect(socket.closedWith).toBeUndefined();
      vi.advanceTimersByTime(50_000);
      expect(socket.ofType('closed')).toEqual([{ type: 'closed', reason: 'time_limit' }]);
      expect(socket.closedWith?.code).toBe(CLOSE_NORMAL);
      expect(provider.closed).toBe(true);
      const { report } = await finished();
      expect(report.endReason).toBe('time_limit');
      expect(report.durationMs).toBe(120_000);
      // la nota de cierre se manda una sola vez
      expect(provider.texts).toHaveLength(2);
    });

    it('ends a public demo session at its demo limit, not the round limit (F8)', async () => {
      api.response = redeemResponse({ maxSeconds: 1200, demo: { maxSeconds: 90 } });
      await start();
      vi.advanceTimersByTime(90_000);
      expect(socket.ofType('closed')).toEqual([{ type: 'closed', reason: 'time_limit' }]);
      const { report } = await finished();
      expect(report.endReason).toBe('time_limit');
      expect(report.durationMs).toBe(90_000);
    });

    it('never lets a demo session exceed DEMO_LIVE_ROUND_SECONDS (F8)', async () => {
      api.response = redeemResponse({ maxSeconds: 1200, demo: { maxSeconds: 600 } });
      await start();
      vi.advanceTimersByTime(15_000);
      expect(socket.ofType('time')).toEqual([
        { type: 'time', remainingSeconds: DEMO_LIVE_ROUND_SECONDS - 15 },
      ]);
    });

    it('computes time marks', () => {
      expect(nextTimeMark(1200)).toBe(1185);
      expect(nextTimeMark(70)).toBe(60);
      expect(nextTimeMark(60)).toBe(55);
    });

    it('ends idle sessions as disconnected', async () => {
      await start();
      vi.advanceTimersByTime(125_000);
      expect(socket.closedWith?.code).toBe(CLOSE_TIMEOUT);
      expect((await finished()).report.endReason).toBe('disconnected');
    });
  });

  describe('end reasons', () => {
    it('finish -> candidate_finished', async () => {
      await start();
      vi.advanceTimersByTime(5_000);
      await handler.onMessage(json({ type: 'finish' }), false);
      expect(socket.ofType('closed')).toEqual([{ type: 'closed', reason: 'candidate_finished' }]);
      expect(socket.closedWith?.code).toBe(CLOSE_NORMAL);
      const { id, report } = await finished();
      expect(id).toBe(redeemResponse().voiceSessionId);
      expect(report).toMatchObject({
        endReason: 'candidate_finished',
        durationMs: 5_000,
        provider: 'gemini-live',
        model: 'fake-live',
      });
    });

    it('socket closed by the client -> disconnected', async () => {
      await start();
      handler.onSocketClosed();
      expect(provider.closed).toBe(true);
      expect((await finished()).report.endReason).toBe('disconnected');
    });

    it('provider quota error -> error quota_exceeded then provider_error', async () => {
      await start();
      provider.fire({ type: 'error', kind: 'quota_exceeded' });
      expect(socket.ofType('error')).toEqual([expect.objectContaining({ code: 'quota_exceeded' })]);
      expect(socket.ofType('closed')).toEqual([{ type: 'closed', reason: 'provider_error' }]);
      expect(socket.closedWith?.code).toBe(CLOSE_PROVIDER);
      expect((await finished()).report.endReason).toBe('provider_error');
    });

    it('provider closing on its own -> provider_unavailable + provider_error', async () => {
      await start();
      provider.fire({ type: 'closed', reason: 'provider_closed' });
      expect(socket.ofType('error')).toEqual([
        expect.objectContaining({ code: 'provider_unavailable' }),
      ]);
      expect((await finished()).report.endReason).toBe('provider_error');
    });

    it('provider connect failure after redeem -> provider_error report', async () => {
      provider.failConnect = true;
      await start();
      expect(socket.ofType('error')).toEqual([
        { type: 'error', code: 'provider_unavailable', message: 'Voice provider unavailable' },
      ]);
      expect(socket.closedWith?.code).toBe(CLOSE_PROVIDER);
      const { report } = await finished();
      expect(report).toMatchObject({ endReason: 'provider_error', recording: null, segments: [] });
    });

    it('end_interview -> acknowledges, lets the farewell play, then completed', async () => {
      await start();
      provider.fire({ type: 'audio', pcm24k: Buffer.alloc(24_000 * 2) }); // 1 s de despedida
      provider.fire({ type: 'tool_call', id: 'call-1', name: 'end_interview' });
      expect(provider.toolResponses).toEqual([
        {
          id: 'call-1',
          name: 'end_interview',
          response: { output: 'ok', note: 'The interview is closed. Do not say anything else.' },
        },
      ]);
      provider.fire({ type: 'turn_complete' });
      vi.advanceTimersByTime(1_000);
      expect(socket.closedWith).toBeUndefined();
      vi.advanceTimersByTime(600);
      // Con audio que guardar, el socket sigue abierto hasta que la grabación queda subida (con
      // el socket cerrado, Cloud Run le quita la CPU al servicio y la codificación no termina).
      expect(socket.closedWith).toBeUndefined();
      expect(socket.ofType('closed')).toEqual([]);
      expect((await finished()).report.endReason).toBe('completed');
      expect(store.puts).toHaveLength(1);
      expect(socket.ofType('closed')).toEqual([{ type: 'closed', reason: 'completed' }]);
      expect(socket.closedWith).toBeDefined();
    });

    it('drops whatever the model says after the farewell turn is complete', async () => {
      await start();
      provider.fire({ type: 'audio', pcm24k: Buffer.alloc(24_000 * 2) });
      provider.fire({
        type: 'transcript',
        speaker: 'interviewer',
        text: 'Gracias, hasta luego.',
        finished: true,
      });
      provider.fire({ type: 'tool_call', id: 'call-1', name: 'end_interview' });
      provider.fire({ type: 'turn_complete' });
      const audioFrames = () => socket.sent.filter((d) => typeof d !== 'string').length;
      const sentBefore = audioFrames();
      // El modelo reacciona a la respuesta de la función y vuelve a saludar: no debe salir.
      provider.fire({ type: 'audio', pcm24k: Buffer.alloc(24_000 * 2) });
      provider.fire({
        type: 'transcript',
        speaker: 'interviewer',
        text: 'Hola, bienvenida.',
        finished: true,
      });
      expect(audioFrames()).toBe(sentBefore);
      vi.advanceTimersByTime(5_000);
      const { report } = await finished();
      expect(report.endReason).toBe('completed');
      expect(report.segments.map((segment) => segment.text)).toEqual(['Gracias, hasta luego.']);
    });

    it('end_interview without turn_complete ends after a quiet grace period', async () => {
      await start();
      provider.fire({ type: 'tool_call', id: 'c', name: 'end_interview' });
      vi.advanceTimersByTime(2_000);
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() }); // reinicia el margen
      vi.advanceTimersByTime(2_900);
      expect(socket.closedWith).toBeUndefined();
      vi.advanceTimersByTime(700);
      expect((await finished()).report.endReason).toBe('completed');
    });

    it('answers unknown tools with an error and keeps going', async () => {
      await start();
      provider.fire({ type: 'tool_call', id: 'x', name: 'delete_everything' });
      expect(provider.toolResponses[0]?.response).toEqual({ error: 'unknown_function' });
      vi.advanceTimersByTime(30_000);
      expect(socket.closedWith).toBeUndefined();
    });

    it('client disconnecting during redeem still reports once, without connecting', async () => {
      let release: () => void = () => undefined;
      api.gate = new Promise<void>((r) => {
        release = r;
      });
      const pending = start();
      handler.onSocketClosed();
      release();
      await pending;
      expect(provider.lastOptions).toBeUndefined();
      const { report } = await finished();
      expect(report.endReason).toBe('disconnected');
    });

    it('client disconnecting while the provider connects closes the provider and reports once', async () => {
      let release: () => void = () => undefined;
      provider.gate = new Promise<void>((r) => {
        release = r;
      });
      const pending = start();
      await vi.advanceTimersByTimeAsync(0);
      handler.onSocketClosed();
      release();
      await pending;
      expect(provider.closed).toBe(true);
      expect((await finished()).report.endReason).toBe('disconnected');
    });

    it('reports exactly once whatever happens after the end', async () => {
      await start();
      await handler.onMessage(json({ type: 'finish' }), false);
      handler.onSocketClosed();
      provider.fire({ type: 'closed', reason: 'provider_closed' });
      provider.fire({ type: 'error', kind: 'provider_unavailable' });
      await handler.onMessage(json({ type: 'finish' }), false);
      vi.advanceTimersByTime(2_000_000);
      expect((await finished()).report.endReason).toBe('candidate_finished');
      expect(socket.ofType('closed')).toHaveLength(1);
    });
  });

  describe('recording', () => {
    it('encodes the stereo timeline and uploads it to the redeemed key', async () => {
      await start();
      await candidateSpeaks(200, 0);
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      vi.advanceTimersByTime(1_000);
      await handler.onMessage(json({ type: 'finish' }), false);
      const { report } = await finished();
      expect(encoder.calls).toEqual([
        { bytes: expect.any(Number) as number, format: { sampleRate: 24_000, channels: 2 } },
      ]);
      expect(store.puts).toEqual([
        { key: redeemResponse().recordingKey, bytes: 9, contentType: 'audio/ogg' },
      ]);
      expect(report.recording).toEqual({
        key: redeemResponse().recordingKey,
        mimeType: 'audio/ogg',
        durationMs: 300,
        bytes: 9,
      });
    });

    it('skips the recording when there was no audio', async () => {
      await start();
      await handler.onMessage(json({ type: 'finish' }), false);
      expect((await finished()).report.recording).toBeNull();
      expect(encoder.calls).toHaveLength(0);
    });

    it('reports recording: null when the upload fails, without blocking completion', async () => {
      store.fail = true;
      await start();
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      await handler.onMessage(json({ type: 'finish' }), false);
      const { report } = await finished();
      expect(report.recording).toBeNull();
      expect(logs.some((l) => l.includes('recording not saved'))).toBe(true);
    });

    it('reports recording: null when encoding fails', async () => {
      encoder.fail = true;
      await start();
      provider.fire({ type: 'audio', pcm24k: interviewerChunk() });
      handler.onSocketClosed();
      expect((await finished()).report.recording).toBeNull();
    });
  });

  describe('manual turn detection', () => {
    const startManual = async () => {
      create(1260, { turnDetection: 'manual', turnHangoverMs: 1000, turnPreRollMs: 120 });
      await start();
      await vi.waitFor(() => {
        expect(socket.json().some((m) => m.type === 'ready')).toBe(true);
      });
    };

    it('asks the provider to disable its VAD', async () => {
      await startManual();
      expect(provider.lastOptions?.turnDetection).toBe('manual');
    });

    it('sends no audio before speech, then activityStart with pre-roll and activityEnd after the hangover', async () => {
      await startManual();
      for (let i = 0; i < 10; i++) {
        vi.advanceTimersByTime(FRAME_MS);
        await handler.onMessage(SILENCE, true);
      }
      expect(provider.received).toHaveLength(0);
      expect(provider.activity).toHaveLength(0);

      // 600 ms de voz, una pausa de 600 ms (no cierra) y más voz.
      await candidateSpeaks(600, 600);
      expect(provider.activity.map((a) => a.kind)).toEqual(['start']);
      // El inicio llega con el audio previo (pre-roll) ya reenviado.
      expect(provider.received.length).toBeGreaterThan(15);
      await candidateSpeaks(400, 1200);
      expect(provider.activity.map((a) => a.kind)).toEqual(['start', 'end']);

      // Después del fin del turno, el silencio ya no viaja al proveedor.
      const sent = provider.received.length;
      for (let i = 0; i < 10; i++) {
        vi.advanceTimersByTime(FRAME_MS);
        await handler.onMessage(SILENCE, true);
      }
      expect(provider.received).toHaveLength(sent);
    });
  });
});
