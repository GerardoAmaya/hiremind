import { z } from 'zod';
import { emailSchema, localeSchema, type Locale } from './auth.js';
import { pageQueryFields, pageSchema } from './pagination.js';
import {
  APPLICATION_LINK_MAX,
  APPLICATION_LINKS_MAX,
  APPLICATION_MOTIVATION_MAX,
} from './enum-values.js';

/**
 * Contrato de las cuentas de candidato (opcionales) de la página pública de empleos.
 *
 * Reino de autenticación PROPIO, separado del de las empresas: cookies, audiencia del JWT, tabla de
 * refresh tokens y guard distintos. Una sesión de candidato nunca autoriza /app ni /v1/orgs/*, y
 * una sesión de empresa nunca autoriza /v1/candidate-account/*. Sin contraseñas.
 *
 * Cookies (las pone y borra solo la API; httpOnly, Secure en prod, SameSite=Lax):
 * - `hm_ca`:  access token JWT del candidato (audiencia propia), Path=/, 15 min.
 * - `hm_cr`:  refresh token opaco (rotación con detección de reuso), Path=/api/v1/candidate-auth.
 * - `hm_coa`: transacción OIDC de Google del candidato (state, nonce, PKCE), 10 min,
 *             Path=/api/v1/candidate-auth/google.
 * - `hm_cah`: pista sin secreto (no httpOnly). Su nombre no coincide con NINGUNA cookie de otro
 *             reino (en especial `hm_cs`, la sesión de entrevista): dos cookies con el mismo nombre
 *             harían que el guard de entrevista leyera la equivocada según el orden del header.
 *
 * Autenticación (prefijo /v1/candidate-auth):
 * - GET  /providers                -> 200 { google }
 * - POST /magic-link   body candidateMagicLinkRequest -> 202 { status: 'sent' } SIEMPRE (neutro).
 *                                     La casilla del aviso es opcional: solo pesa al crear la cuenta.
 * - POST /magic-link/preview body candidateTokenRequest -> 200 candidateMagicLinkPreview | 400. NO
 *                                     consume el link: muestra a qué correo (enmascarado) entra
 *                                     antes de confirmar (anti login-CSRF / sustitución de cuenta).
 * - POST /magic-link/verify body candidateMagicLinkVerify -> 200 candidateVerified | 400 (inválido,
 *                                     usado o vencido; un solo uso; o cuenta nueva sin el aviso)
 * - GET  /google/start?returnTo=&consent= -> 302 a Google (cookie hm_coa)
 * - GET  /google/callback          -> 302 a returnTo (/careers/... o /candidate/...) o
 *                                     /candidate/sign-in?error=<candidateAuthErrorCode>
 * - POST /refresh                  -> 200 candidateSession | 401 (reuso: revoca la familia)
 * - POST /logout                   -> 204
 * - GET  /me                       -> 200 candidateSession | 401
 *
 * Cuenta (cookie hm_ca; prefijo /v1/candidate-account):
 * - GET    /profile                -> 200 candidateAccountProfile
 * - PUT    /profile  body candidateProfileInput -> 200 candidateAccountProfile
 * - POST   /cv/:language multipart (cv PDF, 5 MB) -> 200 candidateAccountProfile (sube o
 *                                     reemplaza el CV de ese idioma; :language = es | en)
 * - DELETE /cv/:language           -> 200 candidateAccountProfile | 404 (sin CV en ese idioma)
 * - GET    /cv/:language/url       -> 200 { url, expiresAt } (URL firmada corta) | 404
 * - POST   /cv, GET /cv/url        -> obsoletas (compatibilidad durante el despliegue): el CV del
 *                                     idioma de la cuenta. Se quitarán después.
 * - POST   /photo    multipart (photo JPEG/PNG/WebP, 5 MB) -> 200 candidateAccountProfile. El
 *                                     servidor decodifica, recorta al centro en cuadrado, reduce a
 *                                     256 px y reescribe en WebP (sin EXIF/GPS ni ningún metadato).
 *                                     415 tipo no admitido, 413 grande, 422 corrupta o dimensiones.
 * - POST   /photo/google           -> 200 candidateAccountProfile: copia UNA vez la foto de Google
 *                                     (solo cuentas con Google y la URL guardada al entrar, de un
 *                                     host en lista blanca) | 409 sin foto de Google | 502
 * - DELETE /photo                  -> 200 candidateAccountProfile | 404 (sin foto)
 * - GET    /photo/url              -> 200 candidatePhotoUrl (URL firmada corta) | 404
 *                                     La foto es SOLO de la persona: ninguna empresa la recibe (ni al
 *                                     aplicar, ni en informes, exportaciones o vistas de reclutador).
 * - POST   /import   multipart (cv PDF) -> 200 candidateProfileProposal (NO guarda nada)
 *                                     | 429 rate_limited / quota_exceeded | 503 ai_unavailable
 * - GET    /applications?cursor&limit -> 200 candidateApplicationList, paginada (incluye las hechas
 *                                     como invitado con el mismo correo verificado, ya confirmadas)
 * - POST   /applications/:id/resend-invitation -> 202 { status: 'sent' } (nuevo link de entrevista
 *                                     al correo verificado de la cuenta) | 404 | 409 sin entrevista
 *                                     abierta | 429
 * - POST   /applications/:id/interview-session -> 200 candidateInterviewSession (fija hm_cs, como
 *                                     el link del correo) | 404 (ajena o correo distinto) | 409
 *                                     entrevista no usable (terminada, vencida, cerrada) | 429
 * - POST   /applications/:id/delete-data -> 202 (borra sus datos en ESA empresa, como el link
 *                                     del correo de la aplicación)
 * - GET    /export                 -> 200 candidateDataExport (descarga JSON)
 * - POST   /delete   body candidateAccountDeleteRequest -> 204 (borra la cuenta)
 *
 * Aplicar con el perfil (cookie hm_ca):
 * - POST /v1/careers/:orgSlug/jobs/:jobId/applications/account body candidateAccountApply
 *        -> 201 candidateAccountApplied | 400 cv_required / captcha_failed | 404 | 409 ya aplicó
 *        El CV enviado es el del idioma de la vacante; si no existe, el otro (chooseCvLanguage).
 *        `cvLanguage` (opcional) elige uno; si ese idioma no tiene CV -> 400.
 */

export const CANDIDATE_ACCESS_TTL_SECONDS = 15 * 60;
export const CANDIDATE_REFRESH_TTL_SECONDS = 14 * 24 * 60 * 60;
/** Vida del link mágico de entrada (un solo uso). */
export const CANDIDATE_MAGIC_LINK_TTL_SECONDS = 15 * 60;
export const CANDIDATE_OAUTH_TTL_SECONDS = 10 * 60;

/**
 * Versiones del aviso de privacidad de las cuentas de candidato que la API ACEPTA (al pedir el link
 * mágico, al canjearlo y al iniciar Google). Cambiar el texto del aviso es un despliegue en dos
 * pasos, porque la web (Vercel) sale antes que la API (Cloud Run):
 *  1. la API acepta la versión vigente y la siguiente; la web sigue enviando la vigente;
 *  2. la web pasa a mostrar y enviar la siguiente. La anterior se sigue aceptando mientras haya
 *     clientes viejos en caché (páginas abiertas, links mágicos ya pedidos, cookie OAuth de 10 min).
 * El sufijo `b` es la segunda versión del mismo mes (el nombre sigue siendo `candidate-account-AAAA-MM`).
 * La cuenta guarda la versión que se envió, no la última.
 *
 * Orden obligatorio: el paso 2 se fusiona en main solo cuando el paso 1 ya está desplegado (el
 * workflow Deploy en verde y Cloud Run sirviendo la revisión nueva). Nunca se juntan los dos pasos
 * en un mismo push a main: Vercel publicaría la web antes que la API y la casilla daría 400 (o
 * google_failed) hasta que la API alcance. Comprobación sin enviar correos:
 * GET /api/v1/candidate-auth/google/start?consent=<versión nueva> debe responder 302 a Google, no a
 * /candidate/sign-in?error=google_failed.
 *
 * Límites de rollback: mientras la web envíe una versión, no se revierte la API a una revisión que no
 * la acepte. Cuando se quite una versión de esta lista, no se revierte la web a una revisión que
 * todavía la envíe.
 *
 * - 'candidate-account-2026-12': aviso original de las cuentas.
 * - 'candidate-account-2026-12b': agrega la foto de perfil opcional (solo informativo: no se pide
 *   volver a aceptar; ver PrivacyPanel en la web).
 *
 * Cuándo quitar 'candidate-account-2026-12': en un PR posterior, SOLO de la API, cuando esta versión
 * lleve al menos 14 días en producción (web y API). Para entonces ninguna pestaña razonable sigue con
 * la web anterior; las cuentas y los links mágicos ya guardados con la versión vieja no se vuelven a
 * validar contra esta lista, así que no se rompen. Quitarla antes solo deja con un 400 (o un error al
 * entrar con Google) a quien tenga abierta una página de la web anterior. Después de quitarla, la
 * web ya no se revierte en Vercel a una revisión anterior a la que envía 'candidate-account-2026-12b'.
 */
export const CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED = [
  'candidate-account-2026-12',
  'candidate-account-2026-12b',
] as const;
export const candidateAccountConsentVersionSchema = z.enum(
  CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED,
);
export type CandidateAccountConsentVersion = z.infer<typeof candidateAccountConsentVersionSchema>;

/**
 * Versión del aviso que la web MUESTRA en /privacy y ENVÍA con la casilla. Siempre una de las
 * aceptadas; cambia solo cuando la API ya acepta la nueva (paso 2 de arriba).
 */
export const CANDIDATE_ACCOUNT_CONSENT_VERSION =
  'candidate-account-2026-12b' satisfies CandidateAccountConsentVersion;

/** Códigos que la API pone en /candidate/sign-in?error=... cuando Google no termina. */
export const candidateAuthErrorCodeSchema = z.enum([
  'google_state',
  'google_failed',
  'google_unverified',
  'google_cancelled',
  'google_disabled',
  'consent_required',
]);
export type CandidateAuthErrorCode = z.infer<typeof candidateAuthErrorCodeSchema>;

export function parseCandidateAuthErrorCode(value: unknown): CandidateAuthErrorCode | null {
  const parsed = candidateAuthErrorCodeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ---------- Texto libre en lista blanca ----------

// eslint-disable-next-line no-control-regex -- se buscan justo los caracteres de control.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
// eslint-disable-next-line no-control-regex -- se buscan justo los caracteres de control.
const LINE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

const lineText = (max: number, min = 0) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !LINE_CONTROL_CHARS.test(value), { error: 'invalid characters' });

/** Texto opcional: '' o solo espacios cuenta como ausente (null). */
const optionalLine = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    lineText(max).nullable(),
  );

export const CANDIDATE_NAME_MAX = 120;
export const CANDIDATE_HEADLINE_MAX = 160;
export const CANDIDATE_SUMMARY_MAX = 2000;
export const CANDIDATE_LOCATION_MAX = 120;
export const CANDIDATE_LANGUAGES_MAX = 10;
export const CANDIDATE_LANGUAGE_MAX = 60;
export const CANDIDATE_LINKS_MAX = APPLICATION_LINKS_MAX;

/** Teléfono como texto (dígitos, espacios, +, guiones, puntos y paréntesis). Nunca se llama. */
export const CANDIDATE_PHONE_PATTERN = /^\+?[0-9][0-9 ().-]{5,30}$/;

/**
 * Links del perfil: texto, el servidor NUNCA los visita (sin SSRF). Solo http(s) con dominio
 * para que ninguna UI pinte esquemas peligrosos.
 */
export const candidateLinkSchema = z
  .url({ protocol: /^https?$/, hostname: z.regexes.domain })
  .max(APPLICATION_LINK_MAX);

export const candidateProfileInputSchema = z.strictObject({
  name: lineText(CANDIDATE_NAME_MAX, 2),
  phone: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z.string().trim().regex(CANDIDATE_PHONE_PATTERN).nullable(),
  ),
  location: optionalLine(CANDIDATE_LOCATION_MAX),
  headline: optionalLine(CANDIDATE_HEADLINE_MAX),
  summary: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z
      .string()
      .trim()
      .max(CANDIDATE_SUMMARY_MAX)
      .refine((value) => !CONTROL_CHARS.test(value), { error: 'invalid characters' })
      .nullable(),
  ),
  links: z.array(candidateLinkSchema).max(CANDIDATE_LINKS_MAX),
  languages: z
    .array(lineText(CANDIDATE_LANGUAGE_MAX, 1))
    .max(CANDIDATE_LANGUAGES_MAX)
    .refine((items) => new Set(items.map((i) => i.toLowerCase())).size === items.length, {
      error: 'duplicate language',
    }),
  locale: localeSchema,
});
export type CandidateProfileInput = z.output<typeof candidateProfileInputSchema>;

const isoDate = z.iso.datetime();

export const candidateCvInfoSchema = z.object({
  sizeBytes: z.number().int().min(1),
  uploadedAt: isoDate,
});
export type CandidateCvInfo = z.infer<typeof candidateCvInfoSchema>;

/** Idiomas con CV propio en la cuenta (un CV en español y otro en inglés, ambos opcionales). */
export const CANDIDATE_CV_LANGUAGES = ['es', 'en'] as const satisfies readonly Locale[];
export const candidateCvLanguageSchema = localeSchema;
export type CandidateCvLanguage = Locale;

/** Los CV de la cuenta por idioma; un idioma sin CV no aparece. */
export const candidateCvsSchema = z.object({
  es: candidateCvInfoSchema.optional(),
  en: candidateCvInfoSchema.optional(),
});
export type CandidateCvs = z.infer<typeof candidateCvsSchema>;

/**
 * Qué CV se envía al aplicar: el pedido (si existe), si no el del idioma de la vacante y, si falta,
 * el otro. null = la cuenta no tiene ese CV pedido o no tiene ninguno. La usan la API y la web, así
 * la confirmación muestra exactamente el CV que sale.
 */
export function chooseCvLanguage(
  available: readonly Locale[],
  jobLanguage: Locale,
  requested?: Locale,
): Locale | null {
  if (requested !== undefined) return available.includes(requested) ? requested : null;
  if (available.includes(jobLanguage)) return jobLanguage;
  return CANDIDATE_CV_LANGUAGES.find((language) => available.includes(language)) ?? null;
}

/** Idiomas con CV, en el orden fijo de CANDIDATE_CV_LANGUAGES. */
export function cvLanguagesOf(cvs: CandidateCvs): Locale[] {
  return CANDIDATE_CV_LANGUAGES.filter((language) => cvs[language] !== undefined);
}

/**
 * Una API anterior (durante un despliegue la web nueva sale antes) no manda `cvs`: se arma desde
 * el `cv` heredado en el idioma de la cuenta para que el perfil siga cargando.
 */
function withLegacyCvs(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  if (record.cvs !== undefined) return raw;
  const locale = localeSchema.safeParse(record.locale);
  const legacy = candidateCvInfoSchema.safeParse(record.cv);
  return {
    ...record,
    cvs: locale.success && legacy.success ? { [locale.data]: legacy.data } : {},
  };
}

// ---------- Foto de perfil (solo la ve la propia persona) ----------

/** Tope de la foto subida (antes de procesarla en el servidor). */
export const CANDIDATE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const CANDIDATE_PHOTO_MAX_MB = 5;
export const CANDIDATE_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const candidatePhotoMimeTypeSchema = z.enum(CANDIDATE_PHOTO_MIME_TYPES);
export type CandidatePhotoMimeType = z.infer<typeof candidatePhotoMimeTypeSchema>;
/** Lado mínimo y máximo de la imagen de entrada (sanidad; el servidor la recorta y reduce). */
export const CANDIDATE_PHOTO_MIN_DIMENSION = 64;
export const CANDIDATE_PHOTO_MAX_DIMENSION = 10_000;
/** Píxeles máximos a decodificar (anti bomba de descompresión). */
export const CANDIDATE_PHOTO_MAX_PIXELS = 40_000_000;
/** Lado de la foto guardada (cuadrada, WebP). */
export const CANDIDATE_PHOTO_SIZE = 256;
/** Vida de la URL firmada de la foto (como el access token del candidato). */
export const CANDIDATE_PHOTO_URL_TTL_SECONDS = 15 * 60;

/** URL firmada de solo lectura (http(s); en local apunta al S3 de Docker). */
const signedUrl = z.url({ protocol: /^https?$/ }).max(4096);

export const candidatePhotoUrlSchema = z.object({ url: signedUrl, expiresAt: isoDate });
export type CandidatePhotoUrl = z.infer<typeof candidatePhotoUrlSchema>;

/** La foto en el perfil: URL firmada corta y cuándo cambió (la llave nunca sale del servidor). */
export const candidatePhotoSchema = candidatePhotoUrlSchema.extend({ updatedAt: isoDate });
export type CandidatePhoto = z.infer<typeof candidatePhotoSchema>;

export const candidateAccountProfileSchema = z.preprocess(
  withLegacyCvs,
  z.object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    phone: z.string().nullable(),
    location: z.string().nullable(),
    headline: z.string().nullable(),
    summary: z.string().nullable(),
    links: z.array(z.string()),
    languages: z.array(z.string()),
    locale: localeSchema,
    /** CV por idioma (español e inglés). */
    cvs: candidateCvsSchema,
    /**
     * Obsoleto (compatibilidad con la web anterior durante el despliegue): el CV del idioma de la
     * cuenta o, si falta, el otro. Usar `cvs`. Se quitará después.
     */
    cv: candidateCvInfoSchema.nullable().optional(),
    /**
     * Foto de perfil (solo para la persona). Con default: una API anterior no la manda durante un
     * despliegue (la web nueva sale antes) y el perfil sigue cargando.
     */
    photo: candidatePhotoSchema.nullable().default(null),
    /** Hay una foto de Google que se puede copiar ("Usar mi foto de Google"). */
    googlePhotoAvailable: z.boolean().default(false),
    /** Cómo entra la persona (solo para mostrarlo; no es un secreto). */
    signInMethods: z.array(z.enum(['google', 'email'])),
    consentVersion: z.string(),
    createdAt: isoDate,
    updatedAt: isoDate,
  }),
);
export type CandidateAccountProfile = z.infer<typeof candidateAccountProfileSchema>;

export const candidateSessionSchema = z.object({
  account: z.object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    locale: localeSchema,
    hasCv: z.boolean(),
    /** Idiomas con CV (con default para tolerar una API anterior durante un despliegue). */
    cvLanguages: z.array(localeSchema).max(2).default([]),
    /** URL firmada corta de la foto (solo la ve la persona); default para una API anterior. */
    photoUrl: signedUrl.nullable().default(null),
  }),
});
export type CandidateSession = z.infer<typeof candidateSessionSchema>;

export const candidateProvidersSchema = z.object({ google: z.boolean() });
export type CandidateProviders = z.infer<typeof candidateProvidersSchema>;

// ---------- Entrada por link mágico ----------

/**
 * La casilla del aviso (consent + versión aceptada) va junta o no va: quien ya tiene cuenta pide su
 * link sin marcarla. Si la cuenta no existe y el link no trae el aviso, el canje lo pide.
 */
const consentPair = (value: { consent?: true | undefined; consentVersion?: string | undefined }) =>
  (value.consent === true) === (value.consentVersion !== undefined);

export const candidateMagicLinkRequestSchema = z
  .strictObject({
    email: emailSchema,
    locale: localeSchema.default('es'),
    /** Solo pesa al crear la cuenta: la casilla del aviso de privacidad, con una versión aceptada. */
    consent: z.literal(true).optional(),
    consentVersion: candidateAccountConsentVersionSchema.optional(),
    returnTo: z.string().max(512).optional(),
  })
  .refine(consentPair, { error: 'consent and consentVersion go together' });
export type CandidateMagicLinkRequest = z.infer<typeof candidateMagicLinkRequestSchema>;

export const candidateMagicLinkSentSchema = z.object({ status: z.literal('sent') });
export type CandidateMagicLinkSent = z.infer<typeof candidateMagicLinkSentSchema>;

export const candidateTokenRequestSchema = z.strictObject({
  token: z
    .string()
    .min(32)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
});
export type CandidateTokenRequest = z.infer<typeof candidateTokenRequestSchema>;

/** Canje del link; el aviso puede aceptarse aquí si la cuenta es nueva y el link no lo traía. */
export const candidateMagicLinkVerifySchema = z
  .strictObject({
    token: candidateTokenRequestSchema.shape.token,
    consent: z.literal(true).optional(),
    consentVersion: candidateAccountConsentVersionSchema.optional(),
  })
  .refine(consentPair, { error: 'consent and consentVersion go together' });
export type CandidateMagicLinkVerify = z.infer<typeof candidateMagicLinkVerifySchema>;

/**
 * Vista previa del link (sin consumirlo): el correo enmascarado al que entra y si hace falta
 * aceptar el aviso (cuenta nueva sin la casilla marcada al pedirlo).
 */
export const candidateMagicLinkPreviewSchema = z.object({
  email: z.string(),
  consentRequired: z.boolean(),
});
export type CandidateMagicLinkPreview = z.infer<typeof candidateMagicLinkPreviewSchema>;

/**
 * Correo enmascarado para la vista previa: primera letra del usuario y del dominio, y el TLD.
 * `ana.perez@example.com` -> `a***@e***.com`. Nunca devuelve el correo completo.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  const first = (text: string) => Array.from(text)[0] ?? '';
  return `${first(local)}***@${first(host)}***${tld}`;
}

/** Respuesta del canje: la sesión y a dónde seguir (ya saneado por la API). */
export const candidateVerifiedSchema = candidateSessionSchema.extend({ returnTo: z.string() });
export type CandidateVerified = z.infer<typeof candidateVerifiedSchema>;

// ---------- Importar desde CV (IA) ----------

/** Idioma principal del documento según la IA (para proponer en qué casilla de CV guardarlo). */
export const documentLanguageSchema = z.enum(['es', 'en', 'other']);
export type DocumentLanguage = z.infer<typeof documentLanguageSchema>;

/**
 * Salida de la IA al leer un CV: todo texto, '' cuando no aparece. Se valida con Zod y luego la
 * API la recorta a los topes del perfil (links inválidos se descartan): la persona la revisa y
 * edita antes de guardar; nada se guarda solo.
 */
export const candidateProfileExtractionSchema = z.object({
  name: z.string().max(200),
  headline: z.string().max(400),
  summary: z.string().max(4000),
  location: z.string().max(200),
  phone: z.string().max(60),
  links: z.array(z.string().max(400)).max(10),
  languages: z.array(z.string().max(80)).max(15),
  documentLanguage: documentLanguageSchema,
});
export type CandidateProfileExtraction = z.infer<typeof candidateProfileExtractionSchema>;

/** Propuesta ya saneada (null = la IA no encontró ese dato). */
export const candidateProfileProposalSchema = z.object({
  name: z.string().nullable(),
  headline: z.string().nullable(),
  summary: z.string().nullable(),
  location: z.string().nullable(),
  phone: z.string().nullable(),
  links: z.array(z.string()),
  languages: z.array(z.string()),
  /** Idioma del PDF (default para tolerar una API anterior durante un despliegue). */
  documentLanguage: documentLanguageSchema.default('other'),
  /** Versión del prompt que produjo la propuesta (trazabilidad). */
  promptRef: z.string(),
});
export type CandidateProfileProposal = z.infer<typeof candidateProfileProposalSchema>;

// ---------- Aplicaciones ----------

/** Estado visible para el candidato: solo el avance, nunca notas, puntajes ni motivos. */
export const candidateApplicationStatusSchema = z.enum([
  'SUBMITTED',
  'IN_REVIEW',
  'INVITED',
  'NOT_SELECTED',
]);
export type CandidateApplicationStatus = z.infer<typeof candidateApplicationStatusSchema>;

/**
 * Estado de la entrevista de una aplicación invitada, visto desde la cuenta (nunca el token):
 * - available: se puede entrar ya con "Ir a la entrevista" (incluye GRADING: la defensa sigue);
 * - in_review: el candidato ya terminó su parte y la empresa evalúa (EVALUATING);
 * - completed: la entrevista terminó;
 * - expired:   el link venció pero la entrevista sigue abierta: se puede pedir uno nuevo;
 * - ended:     la entrevista quedó vencida (estado EXPIRED, terminal): ya no se puede reenviar;
 * - closed:    cancelada, con borrado pedido o la empresa ya no recibe candidatos.
 */
export const candidateInterviewAccessSchema = z.enum([
  'available',
  'in_review',
  'completed',
  'expired',
  'ended',
  'closed',
]);
export type CandidateInterviewAccess = z.infer<typeof candidateInterviewAccessSchema>;

export const candidateApplicationSchema = z.object({
  id: z.uuid(),
  status: candidateApplicationStatusSchema,
  /** Solo en aplicaciones con invitación a entrevista (status INVITED); null en las demás. */
  interview: candidateInterviewAccessSchema.nullable(),
  jobTitle: z.string(),
  organizationName: z.string(),
  /**
   * Slug de la página pública (para enlazar la vacante); null si la empresa cambió de slug, ya no
   * es pública o la vacante dejó de estar publicada (el link daría 404).
   */
  organizationSlug: z.string().nullable(),
  jobId: z.uuid(),
  submittedAt: isoDate,
});
export type CandidateApplication = z.infer<typeof candidateApplicationSchema>;

export const candidateApplicationListSchema = pageSchema(candidateApplicationSchema);
/** "Mis aplicaciones": solo página (ver pagination.ts), las más nuevas primero. */
export const candidateApplicationListQuerySchema = z.strictObject({ ...pageQueryFields });
export type CandidateApplicationListQuery = z.infer<typeof candidateApplicationListQuerySchema>;

export const candidateAccountApplySchema = z.strictObject({
  consent: z.literal(true),
  consentVersion: z.string().min(1).max(64),
  motivation: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .trim()
      .max(APPLICATION_MOTIVATION_MAX)
      .refine((value) => !CONTROL_CHARS.test(value), { error: 'invalid characters' })
      .optional(),
  ),
  turnstileToken: z.string().max(2048).optional(),
  locale: localeSchema.default('es'),
  /** CV a enviar (lista blanca es | en). Sin él: el del idioma de la vacante o, si falta, el otro. */
  cvLanguage: candidateCvLanguageSchema.optional(),
});
export type CandidateAccountApply = z.infer<typeof candidateAccountApplySchema>;

export const candidateAccountAppliedSchema = z.object({
  status: z.literal('submitted'),
  application: candidateApplicationSchema,
  /** Idioma del CV que se envió (solo para confirmarlo a la persona; no se guarda aparte). */
  cvLanguage: localeSchema.optional(),
});
export type CandidateAccountApplied = z.infer<typeof candidateAccountAppliedSchema>;

// ---------- Privacidad ----------

export const candidateCvUrlSchema = z.object({ url: z.url(), expiresAt: isoDate });
export type CandidateCvUrl = z.infer<typeof candidateCvUrlSchema>;

/** Un CV de la cuenta en la exportación: idioma, metadatos y URL firmada corta del PDF. */
export const candidateCvFileSchema = candidateCvUrlSchema.extend({
  language: localeSchema,
  sizeBytes: z.number().int().min(1),
  uploadedAt: isoDate,
});
export type CandidateCvFile = z.infer<typeof candidateCvFileSchema>;

export const candidateDataExportSchema = z.object({
  exportedAt: isoDate,
  format: z.literal('hiremind-candidate-export@2'),
  profile: candidateAccountProfileSchema,
  /** Evidencia del consentimiento (versión del aviso y cuándo se aceptó) y del correo verificado. */
  consent: z.object({ version: z.string(), acceptedAt: isoDate }),
  emailVerifiedAt: isoDate,
  /**
   * Los PDF de los CV (español e inglés): URL firmada corta (vence en minutos; después se descargan
   * desde "Mi perfil"). Vacío si la cuenta no tiene CV.
   */
  cvFiles: z.array(candidateCvFileSchema).max(2),
  /** La foto de perfil (WebP), URL firmada corta; null si no hay. */
  photoFile: candidatePhotoSchema.nullable().default(null),
  /**
   * Dirección de la foto de Google que se guarda al entrar con Google (no la imagen); null si no
   * hay. Campo agregado sin romper el formato @2 (default null para exportaciones anteriores).
   */
  googlePhotoUrl: z.url().nullable().default(null),
  applications: z.array(candidateApplicationSchema),
});
export type CandidateDataExport = z.infer<typeof candidateDataExportSchema>;

/** Confirmación explícita: escribir el propio correo. */
export const candidateAccountDeleteRequestSchema = z.strictObject({ confirmEmail: emailSchema });
export type CandidateAccountDeleteRequest = z.infer<typeof candidateAccountDeleteRequestSchema>;

/** Reenvío del link de entrevista desde "Mis aplicaciones" (al correo verificado de la cuenta). */
export const candidateInvitationResentSchema = z.object({ status: z.literal('sent') });
export type CandidateInvitationResent = z.infer<typeof candidateInvitationResentSchema>;

/** Área de la entrevista que retoma la sesión hm_cs (la misma ruta limpia tras canjear el link). */
export const CANDIDATE_INTERVIEW_PATH = '/i';

/**
 * "Ir a la entrevista" desde "Mis aplicaciones": la API fija la cookie de entrevista hm_cs (la
 * misma del link del correo) y responde a dónde ir. Nunca devuelve el token del link.
 */
export const candidateInterviewSessionSchema = z.object({
  status: z.literal('ready'),
  url: z.literal(CANDIDATE_INTERVIEW_PATH),
});
export type CandidateInterviewSession = z.infer<typeof candidateInterviewSessionSchema>;
