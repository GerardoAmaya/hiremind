import { describe, expect, it } from 'vitest';
import { ProviderError } from '../../llm/provider-error.js';
import type { VoiceEvent, VoiceSession } from '../voice-session.js';
import { CascadeVoiceProvider, takeSentences } from './cascade-provider.js';
import { RateLimitedError } from './retry.js';
import {
  BROWSER_SPEECH_TTS,
  type ChatStreamEvent,
  type ChatStreamRequest,
  type LlmChatProvider,
  type SttProvider,
  type TtsProvider,
} from './types.js';

// Falsos: ningún test llama a Groq ni a otro proveedor real.
class FakeStt implements SttProvider {
  readonly name = 'fake';
  readonly model = 'fake-whisper';
  readonly calls: number[] = [];
  results: (string | Error)[] = [];
  transcribe(pcm: Buffer): Promise<string> {
    this.calls.push(pcm.length);
    const next = this.results.shift() ?? '';
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
}

type Script =
  ChatStreamEvent[] | Error | ((signal?: AbortSignal) => AsyncIterable<ChatStreamEvent>);

class FakeLlm implements LlmChatProvider {
  readonly name = 'fake';
  readonly model = 'fake-chat';
  readonly requests: ChatStreamRequest[] = [];
  scripts: Script[] = [];
  async *stream(request: ChatStreamRequest): AsyncIterable<ChatStreamEvent> {
    this.requests.push({ ...request, messages: [...request.messages] });
    const script = this.scripts.shift() ?? [];
    if (script instanceof Error) throw script;
    if (typeof script === 'function') {
      yield* script(request.signal);
      return;
    }
    for (const event of script) yield event;
  }
}

const text = (delta: string): ChatStreamEvent => ({ type: 'text', delta });
const call = (id: string, name: string, args: unknown): ChatStreamEvent => ({
  type: 'tool_call',
  call: { id, name, arguments: JSON.stringify(args) },
});

const SECOND = Buffer.alloc(32_000); // 1 s de PCM a 16 kHz
const noSleep = { sleep: () => Promise.resolve(), random: () => 0.5 };

function setup(tts: TtsProvider = BROWSER_SPEECH_TTS) {
  const stt = new FakeStt();
  const llm = new FakeLlm();
  const provider = new CascadeVoiceProvider({
    stt,
    llm,
    tts,
    backoff: noSleep,
    toolResponseTimeoutMs: 200,
  });
  const events: VoiceEvent[] = [];
  return { stt, llm, provider, events, onEvent: (e: VoiceEvent) => events.push(e) };
}

async function settle(ms = 5): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function speakTurn(session: VoiceSession, audio = SECOND): void {
  session.activityStart();
  session.sendAudio(audio);
  session.activityEnd();
}

const types = (events: VoiceEvent[]) => events.map((e) => e.type);

describe('CascadeVoiceProvider', () => {
  it('declares browser TTS and client-driven turns, and a traceable model', () => {
    const { provider } = setup();
    expect(provider.name).toBe('cascade');
    expect(provider.capabilities).toEqual({ tts: 'browser', clientTurns: true });
    expect(provider.model).toBe('fake-whisper+fake-chat+browser-speech-synthesis');
  });

  it('kickoff: answers a system note with streamed transcript, sentence speaks and turn_complete', async () => {
    const { llm, provider, events, onEvent } = setup();
    llm.scripts = [[text('Hola, soy Lucía. '), text('¿Empezamos'), text('?')]];
    const session = await provider.connect(
      {
        language: 'es',
        systemInstruction: 'PROMPT',
        tools: [{ name: 'end_interview', description: 'd' }],
      },
      onEvent,
    );
    session.sendText('KICKOFF', { respond: true });
    await settle();

    expect(events).toEqual([
      { type: 'transcript', speaker: 'interviewer', text: 'Hola, soy Lucía. ', finished: false },
      { type: 'speak', text: 'Hola, soy Lucía.' },
      { type: 'transcript', speaker: 'interviewer', text: '¿Empezamos', finished: false },
      { type: 'transcript', speaker: 'interviewer', text: '?', finished: false },
      { type: 'speak', text: '¿Empezamos?' },
      { type: 'turn_complete' },
    ]);
    const request = llm.requests[0];
    expect(request?.messages).toEqual([
      { role: 'system', content: 'PROMPT' },
      { role: 'user', content: 'KICKOFF' },
    ]);
    // Funciones sin parámetros: objeto vacío (formato que exige la API).
    expect(request?.tools).toEqual([
      { name: 'end_interview', description: 'd', parameters: { type: 'object', properties: {} } },
    ]);
  });

  it('transcribes a candidate turn and replies with the conversation in context', async () => {
    const { stt, llm, provider, events, onEvent } = setup();
    stt.results = ['Trabajé cinco años en pagos.'];
    llm.scripts = [[text('¿Qué aprendiste?')]];
    const session = await provider.connect({ language: 'es', systemInstruction: 'P' }, onEvent);
    speakTurn(session);
    await settle();

    expect(stt.calls).toEqual([SECOND.length]);
    expect(events[0]).toEqual({
      type: 'transcript',
      speaker: 'candidate',
      text: 'Trabajé cinco años en pagos.',
      finished: true,
    });
    expect(types(events)).toEqual(['transcript', 'transcript', 'speak', 'turn_complete']);
    expect(llm.requests[0]?.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Trabajé cinco años en pagos.',
    });
  });

  it('drops very short turns and Whisper silence hallucinations', async () => {
    const { stt, llm, provider, events, onEvent } = setup();
    stt.results = ['Gracias por ver el video.'];
    const session = await provider.connect({ language: 'es', systemInstruction: 'P' }, onEvent);
    speakTurn(session, Buffer.alloc(3_200)); // 100 ms: ni siquiera se transcribe
    speakTurn(session);
    await settle();
    expect(stt.calls).toEqual([SECOND.length]);
    expect(llm.requests).toHaveLength(0);
    expect(events).toEqual([{ type: 'turn_complete' }]);
  });

  it('STT 429: retries with backoff and then fails in a controlled way (quota_exceeded)', async () => {
    const { stt, llm, provider, events, onEvent } = setup();
    stt.results = [
      new RateLimitedError(undefined),
      new RateLimitedError(undefined),
      new RateLimitedError(undefined),
    ];
    const session = await provider.connect({ language: 'en', systemInstruction: 'P' }, onEvent);
    speakTurn(session);
    await settle();
    expect(stt.calls).toHaveLength(3);
    expect(llm.requests).toHaveLength(0);
    expect(events).toEqual([{ type: 'error', kind: 'quota_exceeded' }]);
    // Tras fallar no procesa más turnos.
    speakTurn(session);
    await settle();
    expect(stt.calls).toHaveLength(3);
  });

  it('STT 429 that recovers on retry continues normally', async () => {
    const { stt, llm, provider, events, onEvent } = setup();
    stt.results = [new RateLimitedError(undefined), 'ok'];
    llm.scripts = [[text('Bien.')]];
    const session = await provider.connect({ language: 'en', systemInstruction: 'P' }, onEvent);
    speakTurn(session);
    await settle();
    expect(stt.calls).toHaveLength(2);
    expect(types(events)).toContain('turn_complete');
  });

  it('LLM failure after retries surfaces as provider_unavailable', async () => {
    const { llm, provider, events, onEvent } = setup();
    llm.scripts = [
      new ProviderError('unavailable'),
      new ProviderError('unavailable'),
      new ProviderError('unavailable'),
    ];
    const session = await provider.connect({ language: 'en', systemInstruction: 'P' }, onEvent);
    session.sendText('K', { respond: true });
    await settle();
    expect(llm.requests).toHaveLength(3);
    expect(events).toEqual([{ type: 'error', kind: 'provider_unavailable' }]);
  });

  it('tool call without text: emits tool_call, waits for the gateway response, then asks again', async () => {
    const { llm, provider, events, onEvent } = setup();
    const args = { questionId: 'q1', path: 'src/a.ts', startLine: 1, endLine: 5 };
    llm.scripts = [[call('c1', 'show_code', args)], [text('¿Por qué este bucle?')]];
    const session = await provider.connect({ language: 'es', systemInstruction: 'P' }, onEvent);
    session.sendText('K', { respond: true });
    await settle();
    expect(events[0]).toEqual({ type: 'tool_call', id: 'c1', name: 'show_code', args });
    expect(llm.requests).toHaveLength(1);

    session.sendToolResponse('c1', 'show_code', { output: 'ok' });
    await settle();
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[1]?.messages.slice(-2)).toEqual([
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', name: 'show_code', arguments: JSON.stringify(args) }],
      },
      { role: 'tool', toolCallId: 'c1', name: 'show_code', content: '{"output":"ok"}' },
    ]);
    expect(types(events).slice(-1)).toEqual(['turn_complete']);
  });

  it('farewell + end_interview in one response does not ask the model again', async () => {
    const { llm, provider, events, onEvent } = setup();
    llm.scripts = [[text('Gracias, hasta pronto.'), call('e1', 'end_interview', {})]];
    const session = await provider.connect({ language: 'es', systemInstruction: 'P' }, onEvent);
    session.sendText('K', { respond: true });
    await settle();
    session.sendToolResponse('e1', 'end_interview', { output: 'ok' });
    await settle();
    expect(llm.requests).toHaveLength(1);
    expect(types(events)).toEqual(['transcript', 'speak', 'tool_call', 'turn_complete']);
  });

  it('invalid tool arguments reach the gateway as no args (it rejects them)', async () => {
    const { llm, provider, events, onEvent } = setup();
    llm.scripts = [
      [{ type: 'tool_call', call: { id: 'x', name: 'show_code', arguments: '{not json' } }],
    ];
    const session = await provider.connect({ language: 'es', systemInstruction: 'P' }, onEvent);
    session.sendText('K', { respond: true });
    await settle(250); // sin respuesta del gateway: vence la espera
    expect(events[0]).toEqual({ type: 'tool_call', id: 'x', name: 'show_code' });
  });

  it('barge-in: activityStart while answering aborts the stream and emits interrupted', async () => {
    const { stt, llm, provider, events, onEvent } = setup();
    llm.scripts = [
      async function* (signal?: AbortSignal) {
        yield text('Una respuesta muy larga. ');
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (signal?.aborted) return;
        yield text('Que nunca termina.');
      },
      [text('Claro, dime.')],
    ];
    stt.results = ['Perdón, una duda.'];
    const session = await provider.connect({ language: 'es', systemInstruction: 'P' }, onEvent);
    session.sendText('K', { respond: true });
    await settle();
    speakTurn(session);
    await settle(80);

    expect(types(events)).toContain('interrupted');
    expect(events.some((e) => e.type === 'speak' && e.text === 'Que nunca termina.')).toBe(false);
    // Lo dicho a medias queda en el historial antes del turno del candidato.
    expect(llm.requests[1]?.messages.slice(-2)).toEqual([
      { role: 'assistant', content: 'Una respuesta muy larga. …' },
      { role: 'user', content: 'Perdón, una duda.' },
    ]);
  });

  it('seeds the conversation with the history of a failover', async () => {
    const { llm, provider, onEvent } = setup();
    llm.scripts = [[text('Sigamos.')]];
    const session = await provider.connect(
      {
        language: 'es',
        systemInstruction: 'P',
        history: [
          { speaker: 'interviewer', text: 'Cuéntame de ti.' },
          { speaker: 'candidate', text: 'Soy backend.' },
        ],
      },
      onEvent,
    );
    session.sendText('RESUME', { respond: true });
    await settle();
    expect(llm.requests[0]?.messages).toEqual([
      { role: 'system', content: 'P' },
      { role: 'assistant', content: 'Cuéntame de ti.' },
      { role: 'user', content: 'Soy backend.' },
      { role: 'user', content: 'RESUME' },
    ]);
  });

  it('server TTS emits audio frames instead of speak', async () => {
    const tts: TtsProvider = {
      target: 'server',
      name: 'fake-tts',
      async *synthesize() {
        await Promise.resolve();
        yield Buffer.alloc(480);
      },
    };
    const { llm, provider, events, onEvent } = setup(tts);
    llm.scripts = [[text('Hola.')]];
    const session = await provider.connect({ language: 'en', systemInstruction: 'P' }, onEvent);
    session.sendText('K', { respond: true });
    await settle();
    expect(types(events)).toEqual(['transcript', 'audio', 'turn_complete']);
    expect(provider.capabilities.tts).toBe('server');
  });

  it('close stops everything silently', async () => {
    const { llm, provider, events, onEvent } = setup();
    llm.scripts = [[text('Hola.')]];
    const session = await provider.connect({ language: 'en', systemInstruction: 'P' }, onEvent);
    session.close();
    session.sendText('K', { respond: true });
    await settle();
    expect(events).toEqual([]);
  });
});

describe('takeSentences', () => {
  it('splits finished sentences and keeps the tail', () => {
    expect(takeSentences('Hola. ¿Qué tal? Bien')).toEqual({
      sentences: ['Hola.', '¿Qué tal?'],
      rest: 'Bien',
    });
    expect(takeSentences('v1.2 es')).toEqual({ sentences: [], rest: 'v1.2 es' });
  });

  it('cuts a very long sentence at a space', () => {
    const long = `${'palabra '.repeat(40)}fin`;
    const { sentences, rest } = takeSentences(long);
    expect(sentences.length).toBeGreaterThan(0);
    expect(sentences.every((s) => s.length <= 240)).toBe(true);
    expect(rest.endsWith('fin')).toBe(true);
  });
});
