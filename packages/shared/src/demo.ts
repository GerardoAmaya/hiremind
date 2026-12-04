import { z } from 'zod';
import { localeSchema, sessionResponseSchema } from './auth.js';

/**
 * Contrato de F8 · Demo público ("cualquier persona prueba el demo en 2 minutos desde la landing",
 * "Demo sin gasto" en docs/plan.md).
 *
 * Flujo:
 * 1. La landing llama `POST /v1/demo/start` (sin sesión). La API crea una empresa demo EFÍMERA
 *    clonada de un blueprint determinista (vacantes, personas, candidatos ficticios en varias
 *    etapas, una entrevista de ejemplo COMPLETA con ronda conductual pregrabada, reto, calificación,
 *    defensa e informe READY; todo sintético, nunca datos de personas reales), inicia sesión al
 *    visitante como OWNER (cookies hm_at / hm_rt de siempre; el refresh vence con la demo) y
 *    responde 201 demoStartResponse.
 * 2. En la empresa demo:
 *    - Toda la IA va en modo fixture/canned (cero costo de Claude o Gemini de texto).
 *    - Los correos no se envían (solo log), no hay efectos en GitHub (repos e invitaciones reales
 *      desactivados), no se puede invitar a correos externos y las subidas tienen un tope menor
 *      (DEMO_UPLOAD_MAX_BYTES). Lo bloqueado responde 403 `demo_feature_disabled`.
 *    - Una sola ronda conductual EN VIVO por visitante (DEMO_LIVE_ROUND_SECONDS, la API y el
 *      gateway de voz la cortan); una segunda responde 409 `demo_live_round_used`. El resto del
 *      recorrido usa la entrevista de ejemplo pregrabada (`sampleInterviewId`).
 * 3. A las DEMO_TTL_SECONDS la empresa vence: las rutas responden 401 y el barrido
 *    (`POST /internal/v1/jobs/demo-sweep`, Cloud Scheduler con OIDC) la borra por completo.
 *
 * Rutas:
 * - POST /v1/demo/start         body demoStartRequest -> 201 demoStartResponse (+ cookies)
 *        Rate limit por IP (DEMO_STARTS_PER_IP_PER_DAY, persistido con la IP en HMAC, nunca en
 *        claro) -> 429 `demo_quota_exceeded`; tope global diario -> 503 `demo_capacity_reached`;
 *        demo apagado -> 404 not_found; Turnstile configurado y token inválido -> 400 `captcha_failed`.
 * - GET  /v1/demo/session       (cookie hm_at, empresa demo) -> 200 demoSessionInfo | 404
 * - POST /v1/demo/live-round/link (cookie hm_at, empresa demo, OWNER)
 *        -> 200 demoLiveRoundLink (rota el magic link de la entrevista en vivo; el token nunca se
 *           guarda en claro) | 409 `demo_live_round_used` si ya se usó la ronda en vivo.
 */

/** Vida de una empresa demo. */
export const DEMO_TTL_SECONDS = 2 * 60 * 60;
/** Duración máxima de la única ronda en vivo del visitante (la cortan la API y el gateway). */
export const DEMO_LIVE_ROUND_SECONDS = 3 * 60;
export const DEMO_LIVE_ROUNDS_PER_VISITOR = 1;
/** Demos por IP y día (contador persistido) y tope de subida dentro de una demo. */
export const DEMO_STARTS_PER_IP_PER_DAY = 3;
export const DEMO_UPLOAD_MAX_BYTES = 1024 * 1024;

export const demoStartRequestSchema = z.strictObject({
  locale: localeSchema.default('es'),
  /** Token de Cloudflare Turnstile (opcional: solo se exige si la API tiene TURNSTILE_SECRET_KEY). */
  turnstileToken: z.string().min(1).max(2048).optional(),
});
export type DemoStartRequest = z.infer<typeof demoStartRequestSchema>;

export const demoFlagsSchema = z.object({
  /** Siempre `fixture` en una demo: salidas deterministas, sin gastar IA. */
  aiMode: z.literal('fixture'),
  emailsDisabled: z.literal(true),
  githubDisabled: z.literal(true),
  externalInvitesDisabled: z.literal(true),
  uploadMaxBytes: z.number().int().positive(),
});
export type DemoFlags = z.infer<typeof demoFlagsSchema>;

export const demoLiveRoundSchema = z.object({
  limitSeconds: z.number().int().positive(),
  /** Rondas en vivo que le quedan al visitante (0 o 1). */
  remaining: z.number().int().nonnegative(),
  /** Entrevista preparada para la ronda en vivo (candidato ficticio "Tú"). */
  interviewId: z.uuid(),
});
export type DemoLiveRound = z.infer<typeof demoLiveRoundSchema>;

export const demoSessionInfoSchema = z.object({
  organizationId: z.uuid(),
  expiresAt: z.iso.datetime(),
  locale: localeSchema,
  /** Entrevista de ejemplo COMPLETA (informe READY, conductual pregrabada con transcripción). */
  sampleInterviewId: z.uuid(),
  sampleJobId: z.uuid(),
  liveRound: demoLiveRoundSchema,
  flags: demoFlagsSchema,
});
export type DemoSessionInfo = z.infer<typeof demoSessionInfoSchema>;

export const demoLiveRoundLinkSchema = z.object({
  /** Ruta relativa de la web (`/i/<token>`): el visitante entra como candidato en otra pestaña. */
  candidatePath: z.string().regex(/^\/i\/[A-Za-z0-9_-]{32,128}$/),
  expiresAt: z.iso.datetime(),
});
export type DemoLiveRoundLink = z.infer<typeof demoLiveRoundLinkSchema>;

export const demoStartResponseSchema = z.object({
  session: sessionResponseSchema,
  demo: demoSessionInfoSchema,
  liveRoundLink: demoLiveRoundLinkSchema,
});
export type DemoStartResponse = z.infer<typeof demoStartResponseSchema>;
