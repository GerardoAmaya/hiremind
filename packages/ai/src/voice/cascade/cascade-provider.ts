import { VOICE_INPUT_SAMPLE_RATE, VOICE_SPEAK_MAX_CHARS } from '@hiremind/shared';
import { isAbortError, ProviderError } from '../../llm/provider-error.js';
import type {
  VoiceEvent,
  VoiceProvider,
  VoiceProviderCapabilities,
  VoiceSession,
  VoiceSessionOptions,
} from '../voice-session.js';
import { withBackoff, type BackoffOptions } from './retry.js';
import type {
  ChatMessage,
  ChatToolCall,
  ChatToolDefinition,
  LlmChatProvider,
  SttProvider,
  TtsProvider,
} from './types.js';

export interface CascadeOptions {
  readonly stt: SttProvider;
  readonly llm: LlmChatProvider;
  readonly tts: TtsProvider;
  /** Tope de tokens por respuesta (las respuestas de voz son cortas). */
  readonly maxTokens?: number;
  /** Mensajes de la conversación que se reenvían en cada turno (cuida los TPM gratuitos). */
  readonly maxHistoryMessages?: number;
  /** Turnos más cortos se descartan (toses, clics: Whisper "alucina" con el silencio). */
  readonly minTurnMs?: number;
  /** Tope de audio de un turno (protege memoria y la cuota de audio). */
  readonly maxTurnMs?: number;
  /** Espera máxima de la respuesta del gateway a una llamada a función. */
  readonly toolResponseTimeoutMs?: number;
  /** Rondas máximas de funciones encadenadas en una misma respuesta. */
  readonly maxToolRounds?: number;
  /** Reintentos ante 429 / 5xx (inyectable en los tests). */
  readonly backoff?: BackoffOptions;
}

// Frases que Whisper inventa con silencio o ruido: si el turno es SOLO esto, se descarta.
const WHISPER_SILENCE_HALLUCINATIONS =
  /^(?:gracias(?: por ver(?: el v[ií]deo)?)?|subt[ií]tulos[^.]*|thank you|thanks for watching!?|you)[.!]?$/i;

/**
 * F7 · Cascada de respaldo: voz a texto (Whisper) -> LLM en streaming -> texto a voz, detrás de la
 * misma interfaz VoiceProvider que Gemini Live. El gateway no cambia: recibe `transcript`,
 * `tool_call`, `interrupted`, `turn_complete` y, según el TTS, `audio` (servidor) o `speak`
 * (navegador). Los turnos del candidato los marca el gateway con `activityStart`/`activityEnd`.
 */
export class CascadeVoiceProvider implements VoiceProvider {
  readonly name = 'cascade' as const;
  readonly model: string;
  readonly capabilities: VoiceProviderCapabilities;

  constructor(private readonly options: CascadeOptions) {
    this.model = `${options.stt.model}+${options.llm.model}+${options.tts.name}`;
    this.capabilities = { tts: options.tts.target, clientTurns: true };
  }

  connect(
    options: VoiceSessionOptions,
    onEvent: (event: VoiceEvent) => void,
  ): Promise<VoiceSession> {
    return Promise.resolve(new CascadeSession(this.options, options, onEvent));
  }
}

class CascadeSession implements VoiceSession {
  private readonly system: string;
  private readonly tools: ChatToolDefinition[];
  private readonly messages: ChatMessage[] = [];
  private readonly maxTokens: number;
  private readonly maxHistory: number;
  private readonly minTurnBytes: number;
  private readonly maxTurnBytes: number;

  private capturing = false;
  private chunks: Buffer[] = [];
  private bytes = 0;
  private closed = false;
  private failed = false;
  private queue: Promise<void> = Promise.resolve();
  private current: AbortController | undefined;
  private readonly lifetime = new AbortController();
  private readonly pendingTools = new Map<string, (response: Record<string, unknown>) => void>();

  constructor(
    private readonly cfg: CascadeOptions,
    private readonly options: VoiceSessionOptions,
    private readonly onEvent: (event: VoiceEvent) => void,
  ) {
    this.system = options.systemInstruction;
    this.tools = (options.tools ?? []).map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters ?? { type: 'object', properties: {} },
    }));
    this.maxTokens = cfg.maxTokens ?? 350;
    this.maxHistory = cfg.maxHistoryMessages ?? 24;
    const bytesPerMs = (VOICE_INPUT_SAMPLE_RATE * 2) / 1000;
    this.minTurnBytes = Math.round((cfg.minTurnMs ?? 400) * bytesPerMs);
    this.maxTurnBytes = Math.round((cfg.maxTurnMs ?? 60_000) * bytesPerMs);
    for (const turn of options.history ?? []) {
      if (!turn.text.trim()) continue;
      this.messages.push(
        turn.speaker === 'candidate'
          ? { role: 'user', content: turn.text }
          : { role: 'assistant', content: turn.text },
      );
    }
  }

  // ------------------------------------------------------------------------------------------
  // VoiceSession
  // ------------------------------------------------------------------------------------------

  sendAudio(pcm16k: Buffer): void {
    if (!this.capturing || this.closed) return;
    if (this.bytes + pcm16k.length > this.maxTurnBytes) return;
    this.chunks.push(pcm16k);
    this.bytes += pcm16k.length;
  }

  endAudio(): void {
    this.activityEnd();
  }

  activityStart(): void {
    if (this.closed) return;
    // Hablar encima del entrevistador lo interrumpe (como Gemini Live).
    if (this.current) {
      this.current.abort();
      this.current = undefined;
      this.emit({ type: 'interrupted' });
    }
    this.capturing = true;
    this.chunks = [];
    this.bytes = 0;
  }

  activityEnd(): void {
    if (!this.capturing || this.closed) return;
    this.capturing = false;
    const audio = Buffer.concat(this.chunks);
    this.chunks = [];
    this.bytes = 0;
    if (audio.length < this.minTurnBytes) return;
    this.enqueue(() => this.handleTurn(audio));
  }

  sendText(text: string, { respond }: { readonly respond: boolean }): void {
    this.enqueue(async () => {
      this.messages.push({ role: 'user', content: text });
      if (respond) await this.respond();
    });
  }

  sendToolResponse(id: string, _name: string, response: Readonly<Record<string, unknown>>): void {
    const resolve = this.pendingTools.get(id);
    if (!resolve) return;
    this.pendingTools.delete(id);
    resolve({ ...response });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.lifetime.abort();
    this.current?.abort();
    for (const resolve of this.pendingTools.values()) resolve({ error: 'closed' });
    this.pendingTools.clear();
  }

  // ------------------------------------------------------------------------------------------
  // Turnos
  // ------------------------------------------------------------------------------------------

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(async () => {
      if (this.closed || this.failed) return;
      await task();
    });
  }

  private async handleTurn(audio: Buffer): Promise<void> {
    let text: string;
    try {
      text = await withBackoff(
        () =>
          this.cfg.stt.transcribe(audio, {
            language: this.options.language,
            signal: this.lifetime.signal,
          }),
        { ...this.cfg.backoff, signal: this.lifetime.signal },
      );
    } catch (error) {
      this.fail(error);
      return;
    }
    if (this.closed) return;
    if (!text || WHISPER_SILENCE_HALLUCINATIONS.test(text)) {
      // Nada que responder: el avatar vuelve a escuchar.
      if (!this.capturing) this.emit({ type: 'turn_complete' });
      return;
    }
    this.emit({ type: 'transcript', speaker: 'candidate', text, finished: true });
    this.messages.push({ role: 'user', content: text });
    // El candidato ya volvió a hablar: se responde al final de ese turno, con ambos en contexto.
    if (this.capturing) return;
    await this.respond();
  }

  private async respond(): Promise<void> {
    const rounds = this.cfg.maxToolRounds ?? 3;
    for (let round = 0; round < rounds; round++) {
      const controller = new AbortController();
      this.current = controller;
      const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
      let text = '';
      let pending = '';
      const calls: ChatToolCall[] = [];
      try {
        await withBackoff(
          async () => {
            for await (const event of this.cfg.llm.stream({
              messages: this.request(),
              tools: this.tools,
              maxTokens: this.maxTokens,
              signal,
            })) {
              if (signal.aborted) break;
              if (event.type === 'tool_call') {
                calls.push(event.call);
                continue;
              }
              text += event.delta;
              this.emit({
                type: 'transcript',
                speaker: 'interviewer',
                text: event.delta,
                finished: false,
              });
              pending += event.delta;
              const { sentences, rest } = takeSentences(pending);
              pending = rest;
              for (const sentence of sentences) await this.say(sentence, signal);
            }
          },
          // Un stream que ya emitió texto no se repite (duplicaría lo dicho).
          { ...this.cfg.backoff, signal, shouldRetry: () => text.length === 0 },
        );
        if (!signal.aborted && pending.trim()) await this.say(pending, signal);
      } catch (error) {
        if (signal.aborted || isAbortError(error)) {
          this.interruptedWith(text);
          return;
        }
        this.current = undefined;
        this.fail(error);
        return;
      }
      if (signal.aborted) {
        this.interruptedWith(text);
        return;
      }

      this.messages.push(
        calls.length > 0
          ? { role: 'assistant', content: text, toolCalls: calls }
          : { role: 'assistant', content: text },
      );
      if (calls.length === 0) break;
      for (const call of calls) {
        const response = await this.callTool(call, signal);
        this.messages.push({
          role: 'tool',
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify(response),
        });
      }
      // Pudo interrumpirse mientras esperaba al gateway (TS no ve el cambio tras el await).
      if (aborted(signal)) {
        this.current = undefined;
        return;
      }
      // Si ya habló (p. ej. despedida + end_interview), no se le pide más; si solo llamó
      // funciones (p. ej. show_code antes de preguntar), se le pide que siga.
      if (text.trim()) break;
    }
    this.current = undefined;
    this.emit({ type: 'turn_complete' });
  }

  /** Frase lista: al navegador (`speak`) o al TTS del servidor (`audio`). */
  private async say(sentence: string, signal: AbortSignal): Promise<void> {
    const text = sentence.trim();
    if (!text) return;
    const tts = this.cfg.tts;
    if (tts.target === 'browser') {
      for (const piece of splitLong(text, VOICE_SPEAK_MAX_CHARS))
        this.emit({ type: 'speak', text: piece });
      return;
    }
    for await (const pcm24k of tts.synthesize(text, { language: this.options.language, signal })) {
      if (signal.aborted) return;
      this.emit({ type: 'audio', pcm24k });
    }
  }

  private callTool(call: ChatToolCall, signal: AbortSignal): Promise<Record<string, unknown>> {
    const args = parseArgs(call.arguments);
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.pendingTools.delete(call.id);
        resolve({ error: 'timeout' });
      }, this.cfg.toolResponseTimeoutMs ?? 5_000);
      const finish = (response: Record<string, unknown>) => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', onAbort);
        resolve(response);
      };
      const onAbort = () => {
        this.pendingTools.delete(call.id);
        finish({ error: 'interrupted' });
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.pendingTools.set(call.id, finish);
      // Los argumentos son del modelo: el gateway los valida (Zod + lista blanca de la sesión).
      this.emit(
        args === undefined
          ? { type: 'tool_call', id: call.id, name: call.name }
          : { type: 'tool_call', id: call.id, name: call.name, args },
      );
    });
  }

  /** Interrumpido: lo que alcanzó a decir queda en el historial (el modelo sabe dónde se cortó). */
  private interruptedWith(text: string): void {
    if (text.trim()) this.messages.push({ role: 'assistant', content: `${text.trim()} …` });
    if (this.current?.signal.aborted) this.current = undefined;
  }

  private request(): ChatMessage[] {
    let start = Math.max(0, this.messages.length - this.maxHistory);
    // Nunca empezar con una respuesta de función huérfana.
    while (start < this.messages.length && this.messages[start]?.role === 'tool') start++;
    return [{ role: 'system', content: this.system }, ...this.messages.slice(start)];
  }

  private fail(error: unknown): void {
    if (this.closed || this.failed) return;
    this.failed = true;
    const quota = error instanceof ProviderError && error.kind === 'rate_limited';
    this.emit({ type: 'error', kind: quota ? 'quota_exceeded' : 'provider_unavailable' });
  }

  private emit(event: VoiceEvent): void {
    if (!this.closed) this.onEvent(event);
  }
}

function aborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/** Argumentos JSON del modelo como objeto plano; undefined si no son un objeto válido. */
function parseArgs(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>) }
      : undefined;
  } catch {
    return undefined;
  }
}

const SOFT_SENTENCE_MAX = 240;

/**
 * Separa las oraciones completas del texto que va llegando (la voz arranca con la primera frase,
 * sin esperar la respuesta entera). Una frase muy larga sin punto se corta en una coma o espacio.
 */
export function takeSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let rest = buffer;
  for (;;) {
    const match = /[.!?…]+["'”)\]]*\s+|\n+/.exec(rest);
    if (match) {
      const end = match.index + match[0].length;
      const sentence = rest.slice(0, end).trim();
      if (sentence) sentences.push(sentence);
      rest = rest.slice(end);
      continue;
    }
    if (rest.length > SOFT_SENTENCE_MAX) {
      const cut = Math.max(
        rest.lastIndexOf(', ', SOFT_SENTENCE_MAX),
        rest.lastIndexOf(' ', SOFT_SENTENCE_MAX),
      );
      const at = cut > 0 ? cut + 1 : SOFT_SENTENCE_MAX;
      sentences.push(rest.slice(0, at).trim());
      rest = rest.slice(at);
      continue;
    }
    return { sentences, rest };
  }
}

function splitLong(text: string, max: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const cut = rest.lastIndexOf(' ', max);
    const at = cut > 0 ? cut : max;
    pieces.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}
