import { z } from 'zod';
import { showCodeMessageSchema, showEvidenceMessageSchema } from './defense-protocol.js';
import {
  engineMessageSchema,
  playbackControlMessageSchema,
  speakMessageSchema,
  vadControlMessageSchema,
} from './voice-engine-protocol.js';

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
// F3: `start` lleva el ticket de voz de un solo uso (ver behavioral.ts); el idioma lo decide la API.
// `finish`: el candidato pulsó "Terminar" (cierra la ronda). `stop`: el micrófono se apagó.
export const clientControlMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start'), ticket: z.string().min(32).max(2048) }),
  z.strictObject({ type: z.literal('stop') }),
  z.strictObject({ type: z.literal('finish') }),
  // F7 · Cascada de respaldo (ver voice-engine-protocol.ts).
  vadControlMessageSchema,
  playbackControlMessageSchema,
]);
export type ClientControlMessage = z.infer<typeof clientControlMessageSchema>;

export const speakerSchema = z.enum(['candidate', 'interviewer']);
export type Speaker = z.infer<typeof speakerSchema>;

/** Estado del entrevistador para animar el avatar. */
export const interviewerStateSchema = z.enum(['listening', 'thinking', 'speaking']);
export type InterviewerState = z.infer<typeof interviewerStateSchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ready'),
    sessionId: z.string(),
    language: languageSchema,
    /** Segundos que quedan en la ronda al empezar esta sesión. */
    remainingSeconds: z.number().int().nonnegative(),
  }),
  /**
   * Subtítulos. Los parciales del mismo turno comparten `turnId`; `final` marca el texto definitivo
   * del turno (la web reemplaza el parcial por el final).
   */
  z.object({
    type: z.literal('transcript'),
    speaker: speakerSchema,
    text: z.string(),
    turnId: z.number().int().nonnegative(),
    final: z.boolean(),
  }),
  z.object({ type: z.literal('state'), value: interviewerStateSchema }),
  /** Tiempo restante, cada 15 s y en los últimos 60 s cada 5 s. */
  z.object({ type: z.literal('time'), remainingSeconds: z.number().int().nonnegative() }),
  z.object({ type: z.literal('interrupted') }),
  /**
   * F6 · Defensa: el entrevistador resalta líneas del snapshot (CODE/QA) o una sección de la
   * entrega (DELIVERABLE/CASE) justo antes de hablar de ellas. El gateway solo relaya lo que pasó
   * la lista blanca de la sesión. Ver defense-protocol.ts.
   */
  showCodeMessageSchema,
  showEvidenceMessageSchema,
  /** F7 · Motor activo y frases para sintetizar en el navegador (ver voice-engine-protocol.ts). */
  engineMessageSchema,
  speakMessageSchema,
  z.object({ type: z.literal('turn_complete') }),
  /** `reason` es un VoiceEndReason (behavioral.ts) o 'error'. */
  z.object({ type: z.literal('closed'), reason: z.string() }),
  z.object({
    type: z.literal('error'),
    code: z.enum([
      'bad_message',
      'unauthorized',
      'provider_unavailable',
      'quota_exceeded',
      'session_limit',
    ]),
    message: z.string(),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;
