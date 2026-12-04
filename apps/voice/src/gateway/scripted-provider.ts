import type { VoiceEvent, VoiceProvider, VoiceSession, VoiceSessionOptions } from '@hiremind/ai';

/** Paso del guion: espera `afterMs` desde el paso anterior y emite el evento. */
export interface ScriptStep {
  readonly afterMs: number;
  readonly event: VoiceEvent;
}

/** Atajos para escribir guiones legibles. */
export const script = {
  say(text: string, afterMs = 0): ScriptStep[] {
    return [
      { afterMs, event: { type: 'audio', pcm24k: Buffer.alloc(4_800) } },
      { afterMs: 0, event: { type: 'transcript', speaker: 'interviewer', text, finished: true } },
      { afterMs: 0, event: { type: 'turn_complete' } },
    ];
  },
  answer(text: string, afterMs = 0): ScriptStep[] {
    return [{ afterMs, event: { type: 'transcript', speaker: 'candidate', text, finished: true } }];
  },
  call(id: string, name: string, args?: Record<string, unknown>, afterMs = 0): ScriptStep[] {
    return [
      {
        afterMs,
        event:
          args === undefined
            ? { type: 'tool_call', id, name }
            : { type: 'tool_call', id, name, args },
      },
    ];
  },
};

/**
 * Proveedor de voz guionado, sin Gemini ni red: al recibir el arranque del gateway (el primer
 * `sendText` con `respond: true`) reproduce los pasos en orden, incluidas llamadas a funciones
 * como `show_code` y `end_interview`. Sirve para probar una sesión completa de punta a punta
 * (canje, resaltados, cierre y reporte) con el gateway real.
 */
export class ScriptedVoiceProvider implements VoiceProvider {
  readonly name = 'gemini-live' as const;
  readonly model = 'scripted';
  readonly toolResponses: { id: string; name: string; response: Record<string, unknown> }[] = [];
  lastOptions: VoiceSessionOptions | undefined;
  closed = false;

  constructor(private readonly steps: readonly ScriptStep[]) {}

  connect(
    options: VoiceSessionOptions,
    onEvent: (event: VoiceEvent) => void,
  ): Promise<VoiceSession> {
    this.lastOptions = options;
    const timers: NodeJS.Timeout[] = [];
    let started = false;
    const play = () => {
      let at = 0;
      for (const step of this.steps) {
        at += step.afterMs;
        timers.push(
          setTimeout(() => {
            if (!this.closed) onEvent(step.event);
          }, at),
        );
      }
    };
    return Promise.resolve({
      sendAudio: () => undefined,
      endAudio: () => undefined,
      sendText: (_text, { respond }) => {
        if (respond && !started) {
          started = true;
          play();
        }
      },
      activityStart: () => undefined,
      activityEnd: () => undefined,
      sendToolResponse: (id, name, response) => {
        this.toolResponses.push({ id, name, response: { ...response } });
      },
      close: () => {
        this.closed = true;
        for (const timer of timers) clearTimeout(timer);
      },
    });
  }
}
