import { z } from 'zod';

/**
 * F7 · Cascada de voz de respaldo. Mensajes que se suman al protocolo navegador <-> gateway
 * (voice-protocol.ts). Vive aparte para que el cambio sea aditivo y no toque el resto del contrato.
 *
 * Motores:
 * - gemini-live: voz a voz (el gateway manda audio PCM 24 kHz; el VAD lo pone el gateway/proveedor).
 * - cascade: Groq Whisper (voz a texto) + LLM en streaming + texto a voz. Con `tts: 'browser'` el
 *   gateway manda el texto a decir (`speak`) y el navegador lo sintetiza; con `tts: 'server'` llega
 *   audio PCM como con Gemini.
 *
 * Con la cascada, el navegador marca los turnos del candidato (`vad`: detector de voz local o
 * pulsar para hablar) y avisa cuándo empieza y termina de sonar la voz sintetizada (`playback`).
 */

/** Motor de voz activo (coincide con `provider` del reporte de cierre). */
export const voiceEngineNameSchema = z.enum(['gemini-live', 'cascade']);
export type VoiceEngineName = z.infer<typeof voiceEngineNameSchema>;

/** Dónde se sintetiza la voz del entrevistador. */
export const voiceTtsTargetSchema = z.enum(['server', 'browser']);
export type VoiceTtsTarget = z.infer<typeof voiceTtsTargetSchema>;

/** Texto máximo de un `speak` (una o pocas frases; la cascada parte por oraciones). */
export const VOICE_SPEAK_MAX_CHARS = 1_000;

/**
 * gateway -> navegador: motor activo. Llega antes de `ready` y otra vez si el gateway cambia de
 * motor a mitad de la ronda (Gemini cayó y sigue la cascada con la misma transcripción).
 */
export const engineMessageSchema = z.object({
  type: z.literal('engine'),
  name: voiceEngineNameSchema,
  tts: voiceTtsTargetSchema,
  /** true si el navegador debe marcar los turnos del candidato con `vad`. */
  clientTurns: z.boolean(),
});
export type EngineMessage = z.infer<typeof engineMessageSchema>;

/** gateway -> navegador: frase del entrevistador para sintetizar en el navegador (tts browser). */
export const speakMessageSchema = z.object({
  type: z.literal('speak'),
  text: z.string().min(1).max(VOICE_SPEAK_MAX_CHARS),
});
export type SpeakMessage = z.infer<typeof speakMessageSchema>;

/** navegador -> gateway: el candidato empezó / terminó de hablar (VAD local o pulsar para hablar). */
export const vadControlMessageSchema = z.strictObject({
  type: z.literal('vad'),
  event: z.enum(['start', 'end']),
});

/** navegador -> gateway: la voz sintetizada en el navegador empezó / terminó de sonar. */
export const playbackControlMessageSchema = z.strictObject({
  type: z.literal('playback'),
  event: z.enum(['start', 'end']),
});
