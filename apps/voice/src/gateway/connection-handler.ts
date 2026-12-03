import { randomUUID } from 'node:crypto';
import type { VoiceEvent, VoiceProvider, VoiceSession } from '@hiremind/ai';
import { interviewerPocPrompt } from '@hiremind/ai';
import {
  clientControlMessageSchema,
  VOICE_MAX_AUDIO_FRAME_BYTES,
  VOICE_MAX_CONTROL_MESSAGE_BYTES,
  type ServerMessage,
} from '@hiremind/shared';

/** Lo mínimo que necesitamos de un WebSocket (permite probar sin red). */
export interface ClientSocket {
  send(data: string | Buffer): void;
  close(code?: number, reason?: string): void;
}

export interface ConnectionLimits {
  readonly maxSessionMs: number;
}

export interface ConnectionLogger {
  log(message: string): void;
  warn(message: string): void;
}

type State = 'idle' | 'connecting' | 'active' | 'closed';

// Códigos de cierre de aplicación (4000-4999).
export const CLOSE_BAD_MESSAGE = 4400;
export const CLOSE_SESSION_LIMIT = 4408;
export const CLOSE_PROVIDER = 4503;

/**
 * Maneja UNA conexión del navegador: valida cada mensaje en lista blanca,
 * abre la sesión con el proveedor y reenvía audio y transcripciones.
 * El prompt del entrevistador se arma aquí, en el servidor; el cliente solo elige idioma.
 */
export class VoiceConnectionHandler {
  readonly sessionId = randomUUID();
  private state: State = 'idle';
  private session: VoiceSession | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly openedAt = Date.now();

  constructor(
    private readonly socket: ClientSocket,
    private readonly provider: VoiceProvider,
    private readonly limits: ConnectionLimits,
    private readonly logger: ConnectionLogger,
  ) {}

  async onMessage(data: Buffer, isBinary: boolean): Promise<void> {
    if (this.state === 'closed') return;
    if (isBinary) {
      this.onAudio(data);
      return;
    }
    await this.onControl(data);
  }

  onSocketClosed(): void {
    this.shutdown();
  }

  private onAudio(data: Buffer): void {
    // PCM 16-bit: longitud par y acotada.
    if (data.length === 0 || data.length > VOICE_MAX_AUDIO_FRAME_BYTES || data.length % 2 !== 0) {
      this.fail('bad_message', 'Invalid audio frame', CLOSE_BAD_MESSAGE);
      return;
    }
    // Audio antes de iniciar o mientras conecta: se descarta.
    if (this.state !== 'active') return;
    this.session?.sendAudio(data);
  }

  private async onControl(data: Buffer): Promise<void> {
    if (data.length > VOICE_MAX_CONTROL_MESSAGE_BYTES) {
      this.fail('bad_message', 'Message too large', CLOSE_BAD_MESSAGE);
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(data.toString('utf8'));
    } catch {
      this.fail('bad_message', 'Invalid JSON', CLOSE_BAD_MESSAGE);
      return;
    }
    const parsed = clientControlMessageSchema.safeParse(json);
    if (!parsed.success) {
      this.fail('bad_message', 'Unknown message', CLOSE_BAD_MESSAGE);
      return;
    }

    const message = parsed.data;
    if (message.type === 'stop') {
      this.session?.endAudio();
      this.send({ type: 'closed', reason: 'client_stop' });
      this.shutdown(1000, 'client_stop');
      return;
    }

    if (this.state !== 'idle') {
      this.fail('bad_message', 'Session already started', CLOSE_BAD_MESSAGE);
      return;
    }
    this.state = 'connecting';
    try {
      this.session = await this.provider.connect(
        {
          language: message.language,
          systemInstruction: interviewerPocPrompt.render({ language: message.language }),
        },
        (event) => {
          this.onProviderEvent(event);
        },
      );
    } catch {
      this.fail('provider_unavailable', 'Voice provider unavailable', CLOSE_PROVIDER);
      return;
    }
    // El socket pudo cerrarse mientras conectábamos (el estado cambia de forma asíncrona).
    if (this.isClosed()) {
      this.session.close();
      return;
    }
    this.state = 'active';
    this.timer = setTimeout(() => {
      this.fail('session_limit', 'Session time limit reached', CLOSE_SESSION_LIMIT);
    }, this.limits.maxSessionMs);
    this.send({ type: 'ready', sessionId: this.sessionId });
    this.logger.log(`voice session ${this.sessionId} started provider=${this.provider.name}`);
  }

  private onProviderEvent(event: VoiceEvent): void {
    if (this.state === 'closed') return;
    switch (event.type) {
      case 'audio':
        this.socket.send(event.pcm24k);
        return;
      case 'transcript':
        this.send({ type: 'transcript', speaker: event.speaker, text: event.text });
        return;
      case 'interrupted':
      case 'turn_complete':
        this.send({ type: event.type });
        return;
      case 'error':
        this.fail(
          event.kind,
          event.kind === 'quota_exceeded' ? 'Voice quota exhausted' : 'Voice provider unavailable',
          CLOSE_PROVIDER,
        );
        return;
      case 'closed':
        this.send({ type: 'closed', reason: event.reason });
        this.shutdown(1000, event.reason);
        return;
    }
  }

  private fail(
    code: Extract<ServerMessage, { type: 'error' }>['code'],
    message: string,
    closeCode: number,
  ): void {
    if (this.state === 'closed') return;
    this.logger.warn(`voice session ${this.sessionId} error=${code}`);
    this.send({ type: 'error', code, message });
    this.shutdown(closeCode, code);
  }

  private isClosed(): boolean {
    return this.state === 'closed';
  }

  private send(message: ServerMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  private shutdown(code?: number, reason?: string): void {
    if (this.state === 'closed') return;
    this.state = 'closed';
    if (this.timer) clearTimeout(this.timer);
    this.session?.close();
    this.socket.close(code, reason);
    const seconds = Math.round((Date.now() - this.openedAt) / 1000);
    this.logger.log(`voice session ${this.sessionId} closed after ${seconds}s`);
  }
}
