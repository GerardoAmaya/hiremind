import type { VoiceEvent, VoiceProvider, VoiceSession, VoiceSessionOptions } from '@hiremind/ai';
import type { VoiceCompleteRequest, VoiceRedeemResponse } from '@hiremind/shared';
import {
  InternalApiUnauthorizedError,
  type InternalApiClient,
} from '../internal-api/internal-api.client.js';
import type { AudioEncoder, RawAudioFormat } from '../recording/audio-encoder.js';
import type { RecordingStore } from '../recording/recording-store.js';

/** Proveedor falso: registra lo que recibe y permite emitir eventos a mano. */
export class FakeVoiceProvider implements VoiceProvider {
  readonly name = 'gemini-live' as const;
  readonly model = 'fake-live';
  readonly received: Buffer[] = [];
  /** Marcas de turno manual en orden, intercaladas con el audio recibido (índice). */
  readonly activity: { kind: 'start' | 'end'; afterFrames: number }[] = [];
  readonly texts: { text: string; respond: boolean }[] = [];
  readonly toolResponses: { id: string; name: string; response: Record<string, unknown> }[] = [];
  lastOptions: VoiceSessionOptions | undefined;
  closed = false;
  audioEnded = false;
  failConnect = false;
  /** Si se define, `connect` espera a esta promesa (para simular conexiones lentas). */
  gate: Promise<void> | undefined;
  private emit: ((event: VoiceEvent) => void) | undefined;

  async connect(
    options: VoiceSessionOptions,
    onEvent: (event: VoiceEvent) => void,
  ): Promise<VoiceSession> {
    if (this.gate) await this.gate;
    if (this.failConnect) throw new Error('down');
    this.lastOptions = options;
    this.emit = onEvent;
    return {
      sendAudio: (pcm) => this.received.push(pcm),
      endAudio: () => {
        this.audioEnded = true;
      },
      sendText: (text, { respond }) => this.texts.push({ text, respond }),
      activityStart: () => this.activity.push({ kind: 'start', afterFrames: this.received.length }),
      activityEnd: () => this.activity.push({ kind: 'end', afterFrames: this.received.length }),
      sendToolResponse: (id, name, response) =>
        this.toolResponses.push({ id, name, response: { ...response } }),
      close: () => {
        this.closed = true;
      },
    };
  }

  fire(event: VoiceEvent): void {
    this.emit?.(event);
  }
}

export const VALID_TICKET = 't'.repeat(40);

export function redeemResponse(overrides: Partial<VoiceRedeemResponse> = {}): VoiceRedeemResponse {
  return {
    voiceSessionId: '11111111-1111-4111-8111-111111111111',
    organizationId: '22222222-2222-4222-8222-222222222222',
    interviewId: '33333333-3333-4333-8333-333333333333',
    roundId: '44444444-4444-4444-8444-444444444444',
    language: 'es',
    systemPrompt: 'SECRET PROMPT',
    promptRef: 'behavioral-interviewer@1',
    voiceName: 'Kore',
    maxSeconds: 1200,
    recordingKey: '22222222-2222-4222-8222-222222222222/recordings/s1.ogg',
    resumed: false,
    ...overrides,
  };
}

/** API interna falsa: canjea VALID_TICKET y guarda los reportes. */
export class FakeInternalApi implements InternalApiClient {
  readonly redeemed: string[] = [];
  readonly completed: { id: string; report: VoiceCompleteRequest }[] = [];
  response: VoiceRedeemResponse = redeemResponse();
  redeemError: Error | undefined;
  gate: Promise<void> | undefined;

  async redeem(ticket: string): Promise<VoiceRedeemResponse> {
    this.redeemed.push(ticket);
    if (this.gate) await this.gate;
    if (this.redeemError) throw this.redeemError;
    if (ticket !== VALID_TICKET) throw new InternalApiUnauthorizedError();
    return this.response;
  }

  complete(id: string, report: VoiceCompleteRequest): Promise<void> {
    this.completed.push({ id, report });
    return Promise.resolve();
  }
}

export class FakeEncoder implements AudioEncoder {
  readonly mimeType = 'audio/ogg' as const;
  calls: { bytes: number; format: RawAudioFormat }[] = [];
  fail = false;

  encode(pcm: Iterable<Buffer>, format: RawAudioFormat): Promise<Buffer> {
    if (this.fail) return Promise.reject(new Error('encoder down'));
    let bytes = 0;
    for (const chunk of pcm) bytes += chunk.length;
    this.calls.push({ bytes, format });
    return Promise.resolve(Buffer.from('OggS-fake'));
  }
}

export class FakeStore implements RecordingStore {
  readonly puts: { key: string; bytes: number; contentType: string }[] = [];
  fail = false;

  put(key: string, body: Buffer, contentType: string): Promise<void> {
    if (this.fail) return Promise.reject(new Error('s3 down'));
    this.puts.push({ key, bytes: body.length, contentType });
    return Promise.resolve();
  }
}
