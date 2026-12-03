import type { VoiceEvent, VoiceProvider, VoiceSession, VoiceSessionOptions } from '@hiremind/ai';

/** Proveedor falso: registra lo que recibe y permite emitir eventos a mano. */
export class FakeVoiceProvider implements VoiceProvider {
  readonly name = 'fake';
  readonly received: Buffer[] = [];
  lastOptions: VoiceSessionOptions | undefined;
  closed = false;
  failConnect = false;
  private emit: ((event: VoiceEvent) => void) | undefined;

  connect(
    options: VoiceSessionOptions,
    onEvent: (event: VoiceEvent) => void,
  ): Promise<VoiceSession> {
    if (this.failConnect) return Promise.reject(new Error('down'));
    this.lastOptions = options;
    this.emit = onEvent;
    return Promise.resolve({
      sendAudio: (pcm) => this.received.push(pcm),
      endAudio: () => undefined,
      close: () => {
        this.closed = true;
      },
    });
  }

  fire(event: VoiceEvent): void {
    this.emit?.(event);
  }
}
