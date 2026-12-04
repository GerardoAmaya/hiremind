import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  type LiveConnectConfig,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import { VOICE_INPUT_SAMPLE_RATE } from '@hiremind/shared';
import {
  GEMINI_LIVE_CAPABILITIES,
  type VoiceEvent,
  type VoiceProvider,
  type VoiceSession,
  type VoiceSessionOptions,
} from './voice-session.js';

const INPUT_MIME = `audio/pcm;rate=${VOICE_INPUT_SAMPLE_RATE}`;

/** Traduce un mensaje de Gemini Live a eventos normalizados. Función pura: fácil de probar. */
export function mapLiveMessage(
  message: Pick<LiveServerMessage, 'serverContent' | 'toolCall'>,
): VoiceEvent[] {
  const events: VoiceEvent[] = [];
  // Llamadas a funciones: nombre, id y argumentos (objeto plano). Los argumentos son datos del
  // modelo, no confiables: quien los use los valida (F6: el gateway con Zod y su lista blanca).
  for (const call of message.toolCall?.functionCalls ?? []) {
    if (!call.name) continue;
    const args = call.args;
    events.push(
      args === undefined
        ? { type: 'tool_call', id: call.id ?? '', name: call.name }
        : { type: 'tool_call', id: call.id ?? '', name: call.name, args: { ...args } },
    );
  }

  const content = message.serverContent;
  if (!content) return events;

  if (content.interrupted) events.push({ type: 'interrupted' });

  for (const part of content.modelTurn?.parts ?? []) {
    const data = part.inlineData?.data;
    if (data && part.inlineData?.mimeType?.startsWith('audio/pcm')) {
      events.push({ type: 'audio', pcm24k: Buffer.from(data, 'base64') });
    }
  }

  const input = content.inputTranscription;
  if (input?.text) {
    events.push({
      type: 'transcript',
      speaker: 'candidate',
      text: input.text,
      finished: input.finished === true,
    });
  }
  const output = content.outputTranscription;
  if (output?.text) {
    events.push({
      type: 'transcript',
      speaker: 'interviewer',
      text: output.text,
      finished: output.finished === true,
    });
  }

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
  /** Sensibilidad para detectar el fin del habla. Por defecto 'low' (no corta pausas naturales). */
  readonly endOfSpeechSensitivity?: 'low' | 'high' | undefined;
}

/** Configuración de la sesión Live. Función pura: se prueba sin red. */
export function buildLiveConnectConfig(
  options: VoiceSessionOptions,
  tuning: GeminiLiveTuning = {},
): LiveConnectConfig {
  const tools = options.tools ?? [];
  const transcribeInput = options.transcription?.input ?? true;
  const transcribeOutput = options.transcription?.output ?? true;
  return {
    responseModalities: [Modality.AUDIO],
    systemInstruction: options.systemInstruction,
    ...(transcribeInput ? { inputAudioTranscription: {} } : {}),
    ...(transcribeOutput ? { outputAudioTranscription: {} } : {}),
    ...(tools.length > 0
      ? {
          tools: [
            {
              functionDeclarations: tools.map((t) => ({
                name: t.name,
                description: t.description,
                ...(t.parameters === undefined ? {} : { parametersJsonSchema: t.parameters }),
              })),
            },
          ],
        }
      : {}),
    // Turnos manuales: el gateway marca inicio y fin del habla; el VAD del proveedor se apaga.
    // Si no, Gemini Live trae END_SENSITIVITY_HIGH por defecto: cierra el turno en cuanto una
    // frase "suena" completa ("Claro."), aunque el candidato siga hablando; se usa LOW.
    realtimeInputConfig: {
      automaticActivityDetection:
        options.turnDetection === 'manual'
          ? { disabled: true }
          : {
              endOfSpeechSensitivity:
                tuning.endOfSpeechSensitivity === 'high'
                  ? EndSensitivity.END_SENSITIVITY_HIGH
                  : EndSensitivity.END_SENSITIVITY_LOW,
              ...(tuning.silenceDurationMs === undefined
                ? {}
                : { silenceDurationMs: tuning.silenceDurationMs }),
            },
    },
    speechConfig: {
      languageCode: options.language === 'es' ? 'es-US' : 'en-US',
      ...(options.voiceName
        ? { voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voiceName } } }
        : {}),
    },
  };
}

/** Historial de la sesión como turnos de Gemini (candidato = user, entrevistador = model). */
export function historyTurns(
  history: VoiceSessionOptions['history'],
): { role: 'user' | 'model'; parts: { text: string }[] }[] {
  return (history ?? [])
    .filter((turn) => turn.text.trim().length > 0)
    .map((turn) => ({
      role: turn.speaker === 'candidate' ? 'user' : 'model',
      parts: [{ text: turn.text }],
    }));
}

export class GeminiLiveProvider implements VoiceProvider {
  readonly name = 'gemini-live' as const;
  readonly capabilities = GEMINI_LIVE_CAPABILITIES;
  private readonly client: GoogleGenAI;

  constructor(
    apiKey: string,
    readonly model: string,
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
        config: buildLiveConnectConfig(options, this.tuning),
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

    // F7 · Cambio de motor a mitad de la ronda: la conversación previa entra como contexto.
    const history = historyTurns(options.history);
    if (history.length > 0) session.sendClientContent({ turns: history, turnComplete: false });

    return {
      sendAudio(pcm16k) {
        session.sendRealtimeInput({
          audio: { data: pcm16k.toString('base64'), mimeType: INPUT_MIME },
        });
      },
      endAudio() {
        session.sendRealtimeInput({ audioStreamEnd: true });
      },
      activityStart() {
        if (options.turnDetection === 'manual') session.sendRealtimeInput({ activityStart: {} });
      },
      activityEnd() {
        if (options.turnDetection === 'manual') session.sendRealtimeInput({ activityEnd: {} });
      },
      sendText(text, { respond }) {
        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text }] }],
          turnComplete: respond,
        });
      },
      sendToolResponse(id, name, response) {
        session.sendToolResponse({ functionResponses: [{ id, name, response: { ...response } }] });
      },
      close() {
        session.close();
      },
    };
  }
}
