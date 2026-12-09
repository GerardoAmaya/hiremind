import { z } from 'zod';
import {
  DEFENSE_HIGHLIGHTS_MAX,
  defenseHighlightInputSchema,
  voiceRedeemDefenseSchema,
} from './defense-protocol.js';
import { TECHNICAL_MAX_SECONDS } from './technical-interview-protocol.js';
import { languageSchema, speakerSchema } from './voice-protocol.js';

/**
 * Contrato de F3 · Ronda conductual por voz.
 *
 * Participantes: web (candidato y reclutador), apps/api y apps/voice (gateway).
 *
 * Flujo:
 * 1. El candidato (cookie `hm_cs`) pide un ticket de voz a la API: un JWT de 60 s y un solo uso.
 * 2. La web abre el WebSocket del gateway y manda `{ type: 'start', ticket }` como primer mensaje
 *    (el ticket nunca va en la URL, para que no quede en logs).
 * 3. El gateway canjea el ticket con la API por una ruta interna firmada con HMAC. La API le
 *    devuelve el prompt del entrevistador ya armado, la voz, el idioma, el límite de tiempo y la
 *    clave de R2 donde guardar la grabación. El gateway no tiene base de datos ni elige rutas.
 * 4. Al terminar, el gateway sube la grabación (Ogg Opus, estéreo: candidato a la izquierda,
 *    entrevistador a la derecha) y reporta transcripción, latencias y motivo de cierre a la API.
 * 5. La API guarda todo y encola la evaluación STAR (Cloud Tasks en producción, cola en proceso
 *    en local y en tests). La evaluación usa Claude cuando hay key; si no, Gemini.
 *
 * Rutas del candidato (cookie hm_cs, prefijo /v1):
 * - POST /v1/candidate/rounds/behavioral/ticket -> 200 voiceTicketResponse
 *     409 conflict si la entrevista no está en CONSENTED o BEHAVIORAL con la ronda en curso,
 *     o si se agotaron los reintentos de conexión. 429 quota_exceeded si la empresa agotó sus
 *     minutos de voz del día.
 * - GET  /v1/candidate/interview -> candidateInterview (F2) + `behavioral: behavioralRoundSummary`
 *
 * Rutas internas (solo gateway -> API; firma HMAC, ver INTERNAL_SIGNATURE_HEADER):
 * - POST /internal/v1/voice/redeem                         body voiceRedeemRequest -> 200 voiceRedeemResponse
 *     401 unauthorized si el ticket es inválido, venció o ya se usó.
 * - POST /internal/v1/voice/sessions/:voiceSessionId/complete  body voiceCompleteRequest -> 202
 *     Idempotente: un segundo `complete` de la misma sesión responde 202 sin cambiar nada.
 *
 * Rutas internas de jobs (Cloud Tasks -> API; token OIDC de Google verificado en la API):
 * - POST /internal/v1/jobs/evaluate-behavioral-round      body evaluateRoundJob -> 204
 * - POST /internal/v1/jobs/sweep-voice-sessions           body {} -> 204 (Cloud Scheduler cada
 *     10 min): borra tickets ISSUED vencidos y cierra como `disconnected` las sesiones ACTIVE que
 *     pasaron el tope sin `complete`. En local corre con un temporizador (cola en proceso).
 *
 * F6: la defensa por voz reutiliza este mismo canje, cierre y barrido (ver defense.ts); el canje
 * devuelve además `roundType: 'DEFENSE'` y `defense` (lista blanca de resaltados).
 *
 * Rutas del reclutador (cookie hm_at; mismo aislamiento por organización que F2):
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/behavioral            -> 200 behavioralRoundDetail
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/behavioral/recording  -> 200 signedUrl (5 min) | 404
 * - POST /v1/orgs/:orgId/interviews/:interviewId/behavioral/evaluate   -> 202 (solo OWNER; reencola
 *     si la evaluación falló o no existe; 409 si ya hay una válida)
 */

// ---------------------------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------------------------

/** Duración objetivo de la ronda. El entrevistador cierra antes si ya tiene suficiente. */
export const BEHAVIORAL_TARGET_MINUTES = 15;
/** Tope duro: al llegar aquí el gateway corta la sesión con `time_limit`. */
export const BEHAVIORAL_MAX_SECONDS = 20 * 60;
/**
 * Tope máximo que admite VOICE_MAX_SESSION_SECONDS en el gateway. La API lo usa para saber cuándo
 * una sesión ACTIVE ya no puede seguir viva (el barrido la cierra pasado este tope más un margen).
 */
export const VOICE_MAX_SESSION_SECONDS_CAP = 1800;
/**
 * Duración máxima que el gateway puede reportar en `complete` (la ronda de voz más larga, la
 * entrevista técnica, más 60 s de despedida en curso).
 */
export const VOICE_MAX_REPORTED_DURATION_MS =
  Math.max(BEHAVIORAL_MAX_SECONDS, TECHNICAL_MAX_SECONDS) * 1000 + 60_000;
/** Vida del ticket de voz (un solo uso). */
export const VOICE_TICKET_TTL_SECONDS = 60;
/** Reconexiones permitidas por ronda si se cae la conexión (sesiones de voz por ronda - 1). */
export const BEHAVIORAL_MAX_RECONNECTS = 2;
/** Minutos de voz por empresa y día (se suman las sesiones del día UTC). */
export const DEFAULT_ORG_VOICE_MINUTES_PER_DAY = 60;

/**
 * Firma de las rutas internas voz -> API:
 *   x-hm-signature: t=<unix segundos>,v1=<hex HMAC-SHA256(INTERNAL_API_SECRET, `${t}.${rawBody}`)>
 * La API rechaza firmas de más de 5 minutos o que no coinciden (comparación en tiempo constante).
 */
export const INTERNAL_SIGNATURE_HEADER = 'x-hm-signature';
export const INTERNAL_SIGNATURE_MAX_SKEW_SECONDS = 300;

// ---------------------------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------------------------

export const roundTypeSchema = z.enum(['BEHAVIORAL', 'CHALLENGE', 'DEFENSE', 'TECHNICAL']);
export type RoundType = z.infer<typeof roundTypeSchema>;

/**
 * Estado de una ronda:
 * PENDING -> IN_PROGRESS -> COMPLETED -> EVALUATING -> EVALUATED
 * EVALUATING -> FAILED (la evaluación falló tras los reintentos; se puede reencolar).
 */
export const roundStatusSchema = z.enum([
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
  'EVALUATING',
  'EVALUATED',
  'FAILED',
]);
export type RoundStatus = z.infer<typeof roundStatusSchema>;

/**
 * Por qué terminó una sesión de voz.
 * - completed: el entrevistador llamó a `end_interview` tras despedirse.
 * - candidate_finished: el candidato pulsó "Terminar".
 * - time_limit: se llegó a BEHAVIORAL_MAX_SECONDS.
 * - disconnected / provider_error: corte inesperado; la ronda sigue IN_PROGRESS y el candidato
 *   puede reconectar (hasta BEHAVIORAL_MAX_RECONNECTS).
 * Los tres primeros cierran la ronda (COMPLETED) y encolan la evaluación.
 */
export const voiceEndReasonSchema = z.enum([
  'completed',
  'candidate_finished',
  'time_limit',
  'disconnected',
  'provider_error',
]);
export type VoiceEndReason = z.infer<typeof voiceEndReasonSchema>;
export const ROUND_CLOSING_END_REASONS: readonly VoiceEndReason[] = [
  'completed',
  'candidate_finished',
  'time_limit',
];

// ---------------------------------------------------------------------------------------------
// Candidato
// ---------------------------------------------------------------------------------------------

export const personaPublicSchema = z.object({
  name: z.string(),
  role: z.enum(['BEHAVIORAL', 'DEFENSE']),
  avatarUrl: z.string().nullable(),
});
export type PersonaPublic = z.infer<typeof personaPublicSchema>;

export const voiceTicketResponseSchema = z.object({
  ticket: z.string().min(32).max(2048),
  expiresAt: z.iso.datetime(),
  language: languageSchema,
  persona: personaPublicSchema,
  maxSeconds: z.number().int().positive(),
  /** Segundos ya usados en sesiones anteriores de esta ronda (si es una reconexión). */
  elapsedSeconds: z.number().int().nonnegative(),
});
export type VoiceTicketResponse = z.infer<typeof voiceTicketResponseSchema>;

export const behavioralRoundSummarySchema = z.object({
  status: roundStatusSchema,
  reconnectsLeft: z.number().int().nonnegative(),
});
export type BehavioralRoundSummary = z.infer<typeof behavioralRoundSummarySchema>;

// ---------------------------------------------------------------------------------------------
// Interno: gateway <-> API
// ---------------------------------------------------------------------------------------------

export const voiceRedeemRequestSchema = z.strictObject({
  ticket: z.string().min(32).max(2048),
});
export type VoiceRedeemRequest = z.infer<typeof voiceRedeemRequestSchema>;

export const voiceRedeemResponseSchema = z.object({
  voiceSessionId: z.uuid(),
  organizationId: z.uuid(),
  interviewId: z.uuid(),
  roundId: z.uuid(),
  language: languageSchema,
  /** Prompt del entrevistador ya armado por la API (packages/ai/prompts). */
  systemPrompt: z.string().min(1),
  /** `id@version` del prompt, para trazabilidad. */
  promptRef: z.string(),
  /** Voz del proveedor (Persona.voice), p. ej. "Kore". */
  voiceName: z.string(),
  /** Segundos que le quedan a la ronda (tope menos lo usado en sesiones anteriores). */
  maxSeconds: z.number().int().positive(),
  /** Clave de R2 donde el gateway debe subir la grabación de ESTA sesión. */
  recordingKey: z.string().min(1).max(512),
  /** true si es una reconexión: el prompt ya le pide al entrevistador retomar. */
  resumed: z.boolean(),
  /**
   * F6 (aditivo): tipo de ronda de la sesión. Ausente = BEHAVIORAL (gateways y APIs de F3).
   * Las dos rondas de voz comparten las rutas internas de canje y cierre.
   */
  roundType: z.enum(['BEHAVIORAL', 'DEFENSE', 'TECHNICAL']).optional(),
  /** F6 (aditivo): solo en la defensa. Lista blanca para validar `show_code` / `show_evidence`. */
  defense: voiceRedeemDefenseSchema.optional(),
  /**
   * F8 (aditivo): sesión de una empresa demo. El gateway corta la sesión a los
   * `maxSeconds` de aquí aunque `maxSeconds` (o su propio tope) sea mayor.
   */
  demo: z.object({ maxSeconds: z.number().int().positive() }).optional(),
});
export type VoiceRedeemResponse = z.infer<typeof voiceRedeemResponseSchema>;

export const transcriptSegmentInputSchema = z.strictObject({
  speaker: speakerSchema,
  text: z.string().trim().min(1).max(4000),
  /** Milisegundos desde el inicio de ESTA sesión de voz. */
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
});
export type TranscriptSegmentInput = z.infer<typeof transcriptSegmentInputSchema>;

export const voiceCompleteRequestSchema = z
  .strictObject({
    endReason: voiceEndReasonSchema,
    durationMs: z.number().int().nonnegative().max(VOICE_MAX_REPORTED_DURATION_MS),
    provider: z.enum(['gemini-live', 'cascade']),
    model: z.string().max(100),
    latency: z.strictObject({
      /** Fin del habla del candidato -> primer audio del entrevistador. */
      p50Ms: z.number().int().nonnegative().nullable(),
      p95Ms: z.number().int().nonnegative().nullable(),
      samples: z.number().int().nonnegative(),
    }),
    segments: z.array(transcriptSegmentInputSchema).max(2000),
    /** null si no hubo audio que grabar o si la subida falló. */
    recording: z
      .strictObject({
        key: z.string().min(1).max(512),
        mimeType: z.literal('audio/ogg'),
        durationMs: z.number().int().nonnegative(),
        bytes: z.number().int().positive(),
      })
      .nullable(),
    /**
     * F6 (aditivo): resaltados relayados al navegador durante la defensa (ver defense.ts). La API
     * los rechaza en una ronda conductual y descarta los que no estén en el banco.
     */
    highlights: z.array(defenseHighlightInputSchema).max(DEFENSE_HIGHLIGHTS_MAX).optional(),
  })
  .refine((v) => v.segments.every((s) => s.endMs >= s.startMs), {
    error: 'segment endMs must be >= startMs',
  });
export type VoiceCompleteRequest = z.infer<typeof voiceCompleteRequestSchema>;

export const evaluateRoundJobSchema = z.strictObject({
  organizationId: z.uuid(),
  roundId: z.uuid(),
});
export type EvaluateRoundJob = z.infer<typeof evaluateRoundJobSchema>;

// ---------------------------------------------------------------------------------------------
// Evaluación STAR (salida de la IA, validada con Zod y verificada contra la transcripción)
// ---------------------------------------------------------------------------------------------

export const behavioralCompetencySchema = z.enum([
  'communication',
  'ownership',
  'collaboration',
  'problem_solving',
  'adaptability',
]);
export type BehavioralCompetency = z.infer<typeof behavioralCompetencySchema>;

/**
 * Evidencia: cita textual del candidato y el inicio del segmento donde está.
 * Regla anti-alucinación: la API descarta toda evidencia cuya cita no aparezca (normalizada)
 * en un segmento del candidato con ese `segmentIndex`. Una competencia sin evidencia válida
 * queda con `score: null`.
 */
export const evidenceSchema = z.object({
  /** Índice del segmento en la transcripción ordenada que se le pasó al modelo. */
  segmentIndex: z.number().int().nonnegative(),
  quote: z.string().min(3).max(400),
});
export type Evidence = z.infer<typeof evidenceSchema>;

/**
 * Señal técnica de las preguntas cortas del final de la ronda (Job.technicalQuestions > 0).
 * Va aparte: NO entra en el puntaje conductual (behavioralScore solo usa las competencias).
 * Cada `evidenceQuote` debe ser textual de un segmento del candidato; la API descarta los ítems
 * cuya cita no aparezca y, si no queda ninguno, la señal pasa a NOT_ASSESSED.
 */
export const technicalSignalSchema = z.enum(['STRONG', 'ADEQUATE', 'WEAK', 'NOT_ASSESSED']);
export type TechnicalSignal = z.infer<typeof technicalSignalSchema>;

export const technicalEvaluationSchema = z.object({
  /** Preguntas técnicas que realmente se hicieron (0 a 3). */
  asked: z.number().int().min(0).max(3),
  signal: technicalSignalSchema,
  summary: z.string().min(1).max(800),
  items: z
    .array(
      z.object({
        question: z.string().min(1).max(300),
        evidenceQuote: z.string().min(3).max(400),
        assessment: z.string().min(1).max(600),
      }),
    )
    .max(3),
});
export type TechnicalEvaluation = z.infer<typeof technicalEvaluationSchema>;

export const behavioralEvaluationSchema = z.object({
  competencies: z
    .array(
      z.object({
        key: behavioralCompetencySchema,
        /** 1 (débil) a 5 (excelente); null si no hubo evidencia suficiente. */
        score: z.number().int().min(1).max(5).nullable(),
        rationale: z.string().min(1).max(800),
        evidence: z.array(evidenceSchema).max(4),
      }),
    )
    .length(5),
  stories: z
    .array(
      z.object({
        question: z.string().min(1).max(300),
        situation: z.string().max(400),
        task: z.string().max(400),
        action: z.string().max(400),
        result: z.string().max(400),
        /** 0 a 1: qué tan completa fue la respuesta STAR. */
        completeness: z.number().min(0).max(1),
        evidence: z.array(evidenceSchema).max(3),
      }),
    )
    .max(8),
  strengths: z.array(z.string().min(1).max(300)).max(5),
  concerns: z.array(z.string().min(1).max(300)).max(5),
  summary: z.string().min(1).max(1200),
  recommendation: z.enum(['strong_yes', 'yes', 'mixed', 'no']),
  /** Opcional y aditivo: las evaluaciones viejas (behavioral-eval@1) no lo traen. */
  technical: technicalEvaluationSchema.optional(),
});
export type BehavioralEvaluation = z.infer<typeof behavioralEvaluationSchema>;

// ---------------------------------------------------------------------------------------------
// Reclutador
// ---------------------------------------------------------------------------------------------

export const transcriptSegmentSchema = z.object({
  index: z.number().int().nonnegative(),
  speaker: speakerSchema,
  text: z.string(),
  /** Milisegundos desde el inicio de la RONDA (las sesiones se encadenan). */
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
});
export type TranscriptSegment = z.infer<typeof transcriptSegmentSchema>;

export const behavioralRoundDetailSchema = z.object({
  roundId: z.uuid(),
  status: roundStatusSchema,
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
  durationMs: z.number().int().nonnegative(),
  persona: personaPublicSchema,
  language: languageSchema,
  sessions: z.array(
    z.object({
      id: z.uuid(),
      endReason: voiceEndReasonSchema.nullable(),
      durationMs: z.number().int().nonnegative(),
      latencyP50Ms: z.number().int().nullable(),
      latencyP95Ms: z.number().int().nullable(),
    }),
  ),
  hasRecording: z.boolean(),
  transcript: z.array(transcriptSegmentSchema),
  /** 0 a 100, derivado de las competencias con puntaje; null mientras no haya evaluación. */
  score: z.number().min(0).max(100).nullable(),
  evaluation: z
    .object({
      result: behavioralEvaluationSchema,
      model: z.string(),
      promptRef: z.string(),
      /** Evidencias descartadas por no aparecer en la transcripción (transparencia). */
      discardedEvidence: z.number().int().nonnegative(),
      createdAt: z.iso.datetime(),
    })
    .nullable(),
});
export type BehavioralRoundDetail = z.infer<typeof behavioralRoundDetailSchema>;

/**
 * Puntaje 0-100 de la ronda: promedio de las competencias con puntaje, leído directo sobre 5
 * (4 de 5 = 80). Antes se estiraba la escala (1 -> 0, 3 -> 50, 4 -> 75) y un candidato sólido se
 * leía como reprobado; el mínimo ahora es 20, no 0.
 * null si ninguna competencia tiene evidencia. Lo usan la API (para guardar) y la web (para mostrar).
 */
export function behavioralScore(evaluation: BehavioralEvaluation): number | null {
  const scored = evaluation.competencies.map((c) => c.score).filter((s): s is number => s !== null);
  if (scored.length === 0) return null;
  const avg = scored.reduce((a, b) => a + b, 0) / scored.length;
  return Math.round((avg / 5) * 100);
}
