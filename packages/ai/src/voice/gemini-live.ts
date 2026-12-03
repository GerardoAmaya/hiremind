import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai';
import { VOICE_INPUT_SAMPLE_RATE } from '@hiremind/shared';
import type {
  VoiceEvent,
  VoiceProvider,
  VoiceSession,
  VoiceSessionOptions,
} from './voice-session.js';

const INPUT_MIME = `audio/pcm;rate=${VOICE_INPUT_SAMPLE_RATE}`;

/** Traduce un mensaje de Gemini Live a eventos normalizados. Función pura: fácil de probar. */
export function mapLiveMessage(message: Pick<LiveServerMessage, 'serverContent'>): VoiceEvent[] {
  const content = message.serverContent;
  if (!content) return [];
  const events: VoiceEvent[] = [];

  if (content.interrupted) events.push({ type: 'interrupted' });

  for (const part of content.modelTurn?.parts ?? []) {
    const data = part.inlineData?.data;
    if (data && part.inlineData?.mimeType?.startsWith('audio/pcm')) {
      events.push({ type: 'audio', pcm24k: Buffer.from(data, 'base64') });
    }
  }

  const inputText = content.inputTranscription?.text;
  if (inputText) events.push({ type: 'transcript', speaker: 'candidate', text: inputText });
  const outputText = content.outputTranscription?.text;
  if (outputText) events.push({ type: 'transcript', speaker: 'interviewer', text: outputText });

  if (content.turnComplete) events.push({ type: 'turn_complete' });
  return events;
}

// Códigos de cierre del WebSocket de Gemini que indican cuota agotada o rate limit.
function isQuotaClose(code: number, reason: string): boolean {
  return code === 1011 && /quota|rate|exhausted|429/i.test(reason);
}

export interface GeminiLiveTuning {
  /** Silencio requerido para cerrar el turno: menor = respuesta más rápida, más riesgo de cortar. */
  readonly silenceDurationMs?: number | undefined;
}

export class GeminiLiveProvider implements VoiceProvider {
  readonly name = 'gemini-live';
  private readonly client: GoogleGenAI;

  constructor(
    apiKey: string,
    private readonly model: string,
    private readonly tuning: GeminiLiveTuning = {},
  ) {
    // La Live API solo existe en v1beta/v1alpha; el SDK usa 'v1' por defecto y responde 404.
    this.client = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
  }

  async connect(
    options: VoiceSessionOptions,
    onEvent: (event: VoiceEvent) => void,
  ): Promise<VoiceSession> {
    let session: Session;
    try {
      session = await this.client.live.connect({
        model: this.model,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: options.systemInstruction,
          inputAudioTranscription: {},
          ...(this.tuning.silenceDurationMs === undefined
            ? {}
            : {
                realtimeInputConfig: {
                  automaticActivityDetection: { silenceDurationMs: this.tuning.silenceDurationMs },
                },
              }),
          outputAudioTranscription: {},
          speechConfig: {
            languageCode: options.language === 'es' ? 'es-US' : 'en-US',
            ...(options.voiceName
              ? { voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voiceName } } }
              : {}),
          },
        },
        callbacks: {
          onmessage: (message) => {
            for (const event of mapLiveMessage(message)) onEvent(event);
          },
          onerror: () => {
            onEvent({ type: 'error', kind: 'provider_unavailable' });
          },
          // El SDK tipa CloseEvent del DOM; en Node usamos solo los campos que necesitamos.
          onclose: (event: { code: number; reason: string }) => {
            if (isQuotaClose(event.code, event.reason)) {
              onEvent({ type: 'error', kind: 'quota_exceeded' });
            }
            onEvent({ type: 'closed', reason: 'provider_closed' });
          },
        },
      });
    } catch {
      // No propagamos el detalle del proveedor: puede incluir datos de la petición.
      onEvent({ type: 'error', kind: 'provider_unavailable' });
      throw new Error('Voice provider unavailable');
    }

    return {
      sendAudio(pcm16k) {
        session.sendRealtimeInput({
          audio: { data: pcm16k.toString('base64'), mimeType: INPUT_MIME },
        });
      },
      endAudio() {
        session.sendRealtimeInput({ audioStreamEnd: true });
      },
      close() {
        session.close();
      },
    };
  }
}
