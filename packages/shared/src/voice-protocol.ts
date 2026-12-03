import { z } from 'zod';

/**
 * Protocolo entre el navegador y el gateway de voz (apps/voice).
 * Mensajes de control en JSON; el audio viaja en frames binarios:
 *  - navegador -> gateway: PCM 16-bit mono a 16 kHz
 *  - gateway -> navegador: PCM 16-bit mono a 24 kHz
 */
export const VOICE_INPUT_SAMPLE_RATE = 16_000;
export const VOICE_OUTPUT_SAMPLE_RATE = 24_000;
// Tamaño máximo de un frame de audio entrante (≈ 1 s de audio a 16 kHz).
export const VOICE_MAX_AUDIO_FRAME_BYTES = 32_000;
// Tamaño máximo de un mensaje de control entrante.
export const VOICE_MAX_CONTROL_MESSAGE_BYTES = 1_024;

export const languageSchema = z.enum(['es', 'en']);
export type Language = z.infer<typeof languageSchema>;

// Lista blanca estricta: cualquier campo extra se rechaza.
export const clientControlMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start'), language: languageSchema }),
  z.strictObject({ type: z.literal('stop') }),
]);
export type ClientControlMessage = z.infer<typeof clientControlMessageSchema>;

export const speakerSchema = z.enum(['candidate', 'interviewer']);
export type Speaker = z.infer<typeof speakerSchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), sessionId: z.string() }),
  z.object({ type: z.literal('transcript'), speaker: speakerSchema, text: z.string() }),
  z.object({ type: z.literal('interrupted') }),
  z.object({ type: z.literal('turn_complete') }),
  z.object({ type: z.literal('closed'), reason: z.string() }),
  z.object({
    type: z.literal('error'),
    code: z.enum(['bad_message', 'provider_unavailable', 'quota_exceeded', 'session_limit']),
    message: z.string(),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;
