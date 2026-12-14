import { z } from 'zod';
import { JOB_LEVEL_VALUES } from './enum-values.js';
import { errorCodeSchema, localeSchema } from './auth.js';
import { roundStatusSchema, roundTypeSchema } from './behavioral.js';
import { challengeTemplateKeySchema } from './challenge.js';
import { isTemplateAllowed, jobCategorySchema, SUPPORTED_JOB_CATEGORIES } from './roles.js';
import {
  employmentTypeSchema,
  jobPostingFields,
  jobPostingResponseFields,
  workplaceTypeSchema,
} from './job-posting.js';
import {
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  pageCursorSchema,
  pageQueryFields,
  pageSchema,
} from './pagination.js';
import {
  DEFAULT_EVALUATION_MODE,
  DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
  evaluationModeSchema,
  isTechnicalQuestionCountValid,
  technicalInterviewQuestionListSchema,
  technicalInterviewQuestionSchema,
  technicalInterviewWeightsSchema,
  TECHNICAL_INTERVIEW_MAX_QUESTIONS,
  TECHNICAL_INTERVIEW_MIN_QUESTIONS,
} from './technical-interview-protocol.js';

/**
 * Contrato de F2 (vacantes, personas, candidatos, entrevistas, magic link) entre apps/api y apps/web.
 * Mismas reglas que auth.ts: la web llama a /api/v1/... (rewrite same-origin), errores { error, message },
 * Origin obligatorio en peticiones que cambian estado, todo acceso por :orgId pasa el guard anti-BOLA.
 *
 * Empresa (cookie hm_at, rol OWNER o RECRUITER salvo que se indique):
 * - GET   /v1/orgs/:orgId/personas                          -> 200 personaList (globales + propias)
 * - POST  /v1/orgs/:orgId/jobs/draft     body jobDraftRequest   -> 200 jobDraft (IA; 429 quota_exceeded)
 * - GET   /v1/orgs/:orgId/jobs?status&cursor&limit          -> 200 jobList (paginada, ver pagination.ts)
 * - GET   /v1/orgs/:orgId/jobs/summary                      -> 200 jobSummary (conteos del panel)
 * - POST  /v1/orgs/:orgId/jobs           body jobInput          -> 201 job
 * - GET   /v1/orgs/:orgId/jobs/:jobId                       -> 200 job | 404
 * - PATCH /v1/orgs/:orgId/jobs/:jobId    body jobPatch          -> 200 job
 * - GET   /v1/orgs/:orgId/candidates?includeArchived&q&cursor&limit -> 200 candidateList (paginada)
 * - GET   /v1/orgs/:orgId/candidates/summary                -> 200 candidateSummary
 * - POST  /v1/orgs/:orgId/candidates     multipart: fields de candidateInput + archivo `cv`
 *                                          (PDF, <= CV_MAX_BYTES, se valida por magic bytes) -> 201 candidate
 *                                          La extracción del perfil con IA es asíncrona (profileStatus).
 * - GET   /v1/orgs/:orgId/candidates/:candidateId           -> 200 candidate
 * - GET   /v1/orgs/:orgId/candidates/:candidateId/cv        -> 200 signedUrl (expira en 5 min)
 * - GET   /v1/orgs/:orgId/interviews?lane&decision&candidateId&jobId&cursor&limit
 *                                                           -> 200 interviewList (paginada)
 * - GET   /v1/orgs/:orgId/interviews/summary                -> 200 interviewSummary (conteos por
 *                                                              estado x decisión, para carriles)
 * - GET   /v1/orgs/:orgId/interviews/:interviewId           -> 200 interviewDetail | 404
 * - POST  /v1/orgs/:orgId/interviews     body interviewInput    -> 201 interview (envía el magic link por correo)
 * - POST  /v1/orgs/:orgId/interviews/:interviewId/cancel    -> 200 interview
 * - POST  /v1/orgs/:orgId/interviews/:interviewId/resend    -> 200 interview (nuevo link, invalida el anterior)
 * - POST  /v1/orgs/:orgId/interviews/:interviewId/decision  body interviewDecisionInput -> 200 interview
 *                                          (REJECTED cancela la entrevista si sigue en curso; PENDING deshace)
 * - GET   /v1/orgs/:orgId/candidates?includeArchived=true   -> 200 candidateList (por defecto sin archivados)
 * - POST  /v1/orgs/:orgId/candidates/:candidateId/archive   -> 200 candidate (409 si ya está archivado)
 * - POST  /v1/orgs/:orgId/candidates/:candidateId/restore   -> 200 candidate (409 si no está archivado)
 *   Invitar a un candidato archivado: 409 `candidate_archived`.
 *
 * Candidato (sin cuenta; entra por magic link):
 * - POST  /v1/candidate/sessions         body candidateSessionRequest -> 200 candidateInterview
 *                                          + cookie hm_cs (httpOnly, SameSite=Lax, Path=/api/v1/candidate,
 *                                          vence con el link). Token inválido/expirado -> 401.
 * - GET   /v1/candidate/interview        (cookie hm_cs)       -> 200 candidateInterview
 * - POST  /v1/candidate/consent          body consentRequest  -> 200 candidateInterview (INVITED -> CONSENTED)
 *
 * Fuera de producción, interview y resend incluyen `devOnlyMagicLink` para probar sin correo.
 */

/**
 * Códigos de error de F2, además de los de auth.ts: 429 `quota_exceeded` (cuota diaria de IA de la
 * empresa) y 503 `ai_unavailable` (proveedor caído, tope global de gasto o respuesta inválida).
 * Van aparte para no romper la UI que traduce ErrorCode exhaustivamente; la web debe agregar sus
 * mensajes y pasar a usar `hiringErrorResponseSchema`.
 */
export const aiErrorCodeSchema = z.enum(['quota_exceeded', 'ai_unavailable']);
/** 409 `candidate_archived`: el candidato está archivado y no admite entrevistas nuevas. */
export const candidateErrorCodeSchema = z.enum(['candidate_archived']);
export type CandidateErrorCode = z.infer<typeof candidateErrorCodeSchema>;
/**
 * Reglas del proceso (409):
 * - `decision_not_allowed`: la decisión no aplica a la decisión actual o al estado de la entrevista
 *   (ver decisionAllowed).
 * - `challenge_not_applicable`: la vacante usa entrevista técnica por voz; no se genera ni publica
 *   reto de código (ahorra tokens de IA de pago).
 */
export const processRuleErrorCodeSchema = z.enum([
  'decision_not_allowed',
  'challenge_not_applicable',
]);
export type ProcessRuleErrorCode = z.infer<typeof processRuleErrorCodeSchema>;
export const hiringErrorCodeSchema = z.enum([
  ...errorCodeSchema.options,
  ...aiErrorCodeSchema.options,
  // F4: dato bien formado pero rechazado por una verificación externa (usuario de GitHub inexistente).
  'validation_failed',
  ...candidateErrorCodeSchema.options,
  ...processRuleErrorCodeSchema.options,
]);
export type HiringErrorCode = z.infer<typeof hiringErrorCodeSchema>;
export const hiringErrorResponseSchema = z.object({
  error: hiringErrorCodeSchema,
  message: z.string(),
});
export type HiringErrorResponse = z.infer<typeof hiringErrorResponseSchema>;

export const MAGIC_LINK_TTL_SECONDS = 7 * 24 * 60 * 60;
export const SIGNED_URL_TTL_SECONDS = 5 * 60;
export const CANDIDATE_SESSION_COOKIE = 'hm_cs';

const id = z.uuid();
const isoDate = z.iso.datetime();
const title = z.string().trim().min(2).max(120);

// ---------- Vacantes ----------

export const jobLevelSchema = z.enum(JOB_LEVEL_VALUES);
export type JobLevel = z.infer<typeof jobLevelSchema>;
// QA y PRODUCT: F4.5; ACCOUNTING, AUDIT y HR: F4.5b. La combinación válida está en roles.ts.
export const challengeTemplateSchema = challengeTemplateKeySchema;
export const jobStatusSchema = z.enum(['DRAFT', 'OPEN', 'CLOSED']);

/** Pesos de las 4 rondas en %; deben sumar 100. Por defecto 20/30/25/25 (plan). */
export const roundWeightsSchema = z
  .strictObject({
    behavioral: z.number().int().min(0).max(100),
    tests: z.number().int().min(0).max(100),
    review: z.number().int().min(0).max(100),
    defense: z.number().int().min(0).max(100),
  })
  .refine((w) => w.behavioral + w.tests + w.review + w.defense === 100, {
    error: 'weights must add up to 100',
  });
export type RoundWeights = z.infer<typeof roundWeightsSchema>;
export const DEFAULT_ROUND_WEIGHTS: RoundWeights = {
  behavioral: 20,
  tests: 30,
  review: 25,
  defense: 25,
};

/** Límites del stack de una vacante: cuántas tecnologías y cuántos caracteres cada una. */
export const STACK_MAX_ITEMS = 15;
export const STACK_ITEM_MAX_LENGTH = 80;
const stack = z
  .array(z.string().trim().min(1).max(STACK_ITEM_MAX_LENGTH))
  .min(1)
  .max(STACK_MAX_ITEMS);

/**
 * Preguntas técnicas cortas al final de la ronda conductual (0 = solo conductual). Conceptuales y
 * de criterio, ancladas al CV y al puesto; nunca código por voz. La base tiene un CHECK 0..3.
 */
export const TECHNICAL_QUESTIONS_MAX = 3;
export const DEFAULT_TECHNICAL_QUESTIONS = 2;
export const technicalQuestionsSchema = z.number().int().min(0).max(TECHNICAL_QUESTIONS_MAX);

/**
 * Preguntas técnicas cortas escritas por el reclutador para la ronda conductual (opcional, 0..3).
 * Una sola línea de 10 a 300 caracteres, sin caracteres de control. Lista vacía = el entrevistador
 * las inventa a partir del CV (comportamiento de siempre, con `technicalQuestions`).
 * Regla de consistencia: con N > 0 preguntas escritas, la cantidad efectiva es N y la API fija
 * `technicalQuestions = N` (ver `effectiveTechnicalQuestionCount`).
 */
export const BEHAVIORAL_QUESTION_TEXT_MIN = 10;
export const BEHAVIORAL_QUESTION_TEXT_MAX = 300;
export const behavioralTechnicalQuestionSchema = z
  .string()
  .trim()
  .min(BEHAVIORAL_QUESTION_TEXT_MIN)
  .max(BEHAVIORAL_QUESTION_TEXT_MAX)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u, {
    error: 'must be a single line without control characters',
  });
export const behavioralTechnicalQuestionListSchema = z
  .array(behavioralTechnicalQuestionSchema)
  .max(TECHNICAL_QUESTIONS_MAX);

/** Cantidad efectiva de preguntas técnicas de la ronda conductual: la lista escrita manda. */
export function effectiveTechnicalQuestionCount(
  written: readonly string[] | null | undefined,
  configured: number,
): number {
  const count = written?.length ?? 0;
  return count > 0 ? Math.min(count, TECHNICAL_QUESTIONS_MAX) : configured;
}

// Campos de una vacante sin valores por defecto: la base de jobInput (crear) y de jobPatch (editar).
const jobFields = {
  title,
  description: z.string().trim().min(20).max(8000),
  level: jobLevelSchema,
  stack,
  language: localeSchema,
  category: jobCategorySchema,
  template: challengeTemplateSchema,
  challengeMinutes: z.number().int().min(30).max(180),
  aiAllowed: z.boolean(),
  weights: roundWeightsSchema,
  behavioralPersonaId: id,
  defensePersonaId: id,
  status: jobStatusSchema,
  technicalQuestions: technicalQuestionsSchema,
  behavioralTechnicalQuestions: behavioralTechnicalQuestionListSchema,
  // Modo de evaluación técnica (ver technical-interview.ts). Con TECHNICAL_INTERVIEW no hay reto,
  // calificación ni defensa; la API fuerza `technicalQuestions` a 0 (redundante con la entrevista).
  evaluationMode: evaluationModeSchema,
  technicalInterviewQuestions: technicalInterviewQuestionListSchema,
  technicalInterviewWeights: technicalInterviewWeightsSchema,
  // Datos de publicación (careers polish, ver job-posting.ts): todos opcionales.
  ...jobPostingFields,
};

/** Error del refinamiento de cantidad de preguntas (lo reutiliza la API sobre el PATCH combinado). */
export const TECHNICAL_QUESTIONS_COUNT_ERROR = `technical interview needs ${String(TECHNICAL_INTERVIEW_MIN_QUESTIONS)} to ${String(TECHNICAL_INTERVIEW_MAX_QUESTIONS)} questions`;

export const jobInputSchema = z
  .strictObject({
    ...jobFields,
    category: jobFields.category.default('ENGINEERING'),
    challengeMinutes: jobFields.challengeMinutes.default(60),
    aiAllowed: jobFields.aiAllowed.default(false),
    weights: jobFields.weights.default(DEFAULT_ROUND_WEIGHTS),
    status: jobFields.status.default('DRAFT'),
    technicalQuestions: jobFields.technicalQuestions.default(DEFAULT_TECHNICAL_QUESTIONS),
    behavioralTechnicalQuestions: jobFields.behavioralTechnicalQuestions.default([]),
    evaluationMode: jobFields.evaluationMode.default(DEFAULT_EVALUATION_MODE),
    technicalInterviewQuestions: jobFields.technicalInterviewQuestions.default([]),
    technicalInterviewWeights: jobFields.technicalInterviewWeights.default(
      DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
    ),
    workplaceType: jobFields.workplaceType.default(null),
    employmentType: jobFields.employmentType.default(null),
    location: jobFields.location.default(null),
    salary: jobFields.salary.default(null),
    showSalary: jobFields.showSalary.default(false),
    responsibilities: jobFields.responsibilities.default([]),
    requirements: jobFields.requirements.default([]),
    benefits: jobFields.benefits.default([]),
  })
  .refine(
    (job) =>
      job.evaluationMode !== 'TECHNICAL_INTERVIEW' ||
      isTechnicalQuestionCountValid(job.technicalInterviewQuestions.length),
    { path: ['technicalInterviewQuestions'], error: TECHNICAL_QUESTIONS_COUNT_ERROR },
  )
  .refine((job) => isTemplateAllowed(job.category, job.template), {
    path: ['template'],
    error: 'template not allowed for this category',
  })
  .refine((job) => SUPPORTED_JOB_CATEGORIES.includes(job.category), {
    path: ['category'],
    error: 'category not available yet',
  });
export type JobInput = z.infer<typeof jobInputSchema>;

/**
 * La API valida categoría/plantilla sobre la vacante YA combinada con el PATCH (isTemplateAllowed).
 * Sin defaults: con `jobInputSchema.partial()` Zod 4 aplica los defaults a los campos ausentes y un
 * PATCH de solo el título reiniciaría duración, pesos, IA permitida y estado.
 */
export const jobPatchSchema = z.strictObject(jobFields).partial();
export type JobPatch = z.infer<typeof jobPatchSchema>;

export const jobSchema = z.object({
  id,
  title: z.string(),
  description: z.string(),
  level: jobLevelSchema,
  stack: z.array(z.string()),
  language: localeSchema,
  category: jobCategorySchema,
  template: challengeTemplateSchema,
  challengeMinutes: z.number(),
  aiAllowed: z.boolean(),
  weights: z.object({
    behavioral: z.number(),
    tests: z.number(),
    review: z.number(),
    defense: z.number(),
  }),
  behavioralPersonaId: id,
  defensePersonaId: id,
  status: jobStatusSchema,
  technicalQuestions: technicalQuestionsSchema,
  // Con default para tolerar una API anterior durante un despliegue.
  behavioralTechnicalQuestions: z.array(z.string()).default([]),
  // Respuestas: con valores por defecto para tolerar una API anterior durante un despliegue.
  evaluationMode: evaluationModeSchema.default(DEFAULT_EVALUATION_MODE),
  technicalInterviewQuestions: z.array(technicalInterviewQuestionSchema).default([]),
  technicalInterviewWeights: z
    .object({ behavioral: z.number(), technical: z.number() })
    .default(DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS),
  /**
   * El modo y las preguntas ya no se pueden cambiar: algún candidato empezó su entrevista (misma
   * entrevista para todos = comparabilidad).
   */
  evaluationLocked: z.boolean().default(false),
  /** Publicada en la página de empleos (solo se ve si además está OPEN). Ver careers.ts. */
  published: z.boolean().default(false),
  ...jobPostingResponseFields,
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type Job = z.infer<typeof jobSchema>;
export const jobListSchema = pageSchema(jobSchema);

/** Query de la lista de vacantes: estado opcional (los selectores piden solo OPEN) + página. */
/** Largo máximo de la búsqueda por título en la lista de vacantes. */
export const JOB_SEARCH_MAX = 100;

export const jobListQuerySchema = z.strictObject({
  status: jobStatusSchema.optional(),
  /** Búsqueda por título (contiene, sin distinguir mayúsculas). Vacía no filtra. */
  q: z
    .string()
    .trim()
    .max(JOB_SEARCH_MAX)
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
  ...pageQueryFields,
});
export type JobListQuery = z.infer<typeof jobListQuerySchema>;

/** Conteos del panel sin bajar la lista: todas las vacantes y las abiertas. */
export const jobSummarySchema = z.object({
  total: z.number().int().min(0),
  open: z.number().int().min(0),
});
export type JobSummary = z.infer<typeof jobSummarySchema>;

/** Asistente de vacante: el reclutador describe el puesto en lenguaje natural. */
export const jobDraftRequestSchema = z.strictObject({
  brief: z.string().trim().min(10).max(2000),
  language: localeSchema,
});
export type JobDraftRequest = z.infer<typeof jobDraftRequestSchema>;

export const jobDraftSchema = z.object({
  title: z.string(),
  description: z.string(),
  level: jobLevelSchema,
  stack: z.array(z.string()),
  template: challengeTemplateSchema,
  /** F4.5: categoría sugerida (opcional; la API la descarta si no cuadra con la plantilla). */
  category: jobCategorySchema.optional(),
  /**
   * Datos de publicación que el asistente saca del texto del reclutador (opcionales: una API vieja
   * no los manda). Las listas llegan ya limpias de la API (puntos válidos, hasta el máximo).
   */
  responsibilities: z.array(z.string()).optional(),
  requirements: z.array(z.string()).optional(),
  benefits: z.array(z.string()).optional(),
  workplaceType: workplaceTypeSchema.nullable().optional(),
  employmentType: employmentTypeSchema.nullable().optional(),
});
export type JobDraft = z.infer<typeof jobDraftSchema>;

// ---------- Personas (entrevistadores) ----------

export const personaRoleSchema = z.enum(['BEHAVIORAL', 'DEFENSE']);

export const personaSchema = z.object({
  id,
  name: z.string(),
  role: personaRoleSchema,
  language: localeSchema,
  voice: z.string(),
  personality: z.string(),
  /** Ruta same-origin del GLB o null (modo 2D). */
  avatarUrl: z.string().nullable(),
  global: z.boolean(),
});
export type Persona = z.infer<typeof personaSchema>;
export const personaListSchema = z.object({ items: z.array(personaSchema) });

// ---------- Candidatos ----------

export const candidateInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
export type CandidateInput = z.infer<typeof candidateInputSchema>;

export const profileStatusSchema = z.enum(['PENDING', 'READY', 'FAILED', 'NONE']);

/** Perfil extraído del CV por IA (validado con Zod en packages/ai antes de guardarse). */
export const candidateProfileSchema = z.object({
  headline: z.string().max(200),
  yearsOfExperience: z.number().min(0).max(60),
  seniority: jobLevelSchema,
  skills: z.array(z.string().max(60)).max(40),
  languages: z.array(z.string().max(40)).max(10),
  experience: z
    .array(
      z.object({
        company: z.string().max(120),
        role: z.string().max(120),
        years: z.number().min(0).max(60),
        highlights: z.array(z.string().max(300)).max(5),
      }),
    )
    .max(10),
  summary: z.string().max(1200),
});
export type CandidateProfile = z.infer<typeof candidateProfileSchema>;

export const candidateSchema = z.object({
  id,
  name: z.string(),
  email: z.string(),
  hasCv: z.boolean(),
  profileStatus: profileStatusSchema,
  profile: candidateProfileSchema.nullable(),
  /**
   * Enlaces (GitHub, LinkedIn, portafolio) que el aspirante dio al aplicar a esta empresa. Solo en
   * la ficha; texto que el servidor nunca visita. Opcional por el desfase de despliegue.
   */
  links: z.array(z.string()).default([]),
  /** Archivado a nivel empresa: oculto por defecto y sin entrevistas nuevas (no borra datos). */
  archivedAt: isoDate.nullable(),
  createdAt: isoDate,
});
export type Candidate = z.infer<typeof candidateSchema>;

/** Largo máximo de la búsqueda por nombre o correo en la lista de candidatos. */
export const CANDIDATE_SEARCH_MAX = 100;

/** Texto de búsqueda por nombre o correo: acotado; uno vacío no filtra. */
const candidateSearchText = z
  .string()
  .trim()
  .max(CANDIDATE_SEARCH_MAX)
  .transform((value) => (value === '' ? undefined : value))
  .optional();

/**
 * Query de la lista de candidatos (lista blanca): `includeArchived=true|false` y página. La
 * búsqueda NO va en la query (ver candidateSearchSchema).
 */
export const candidateListQuerySchema = z.strictObject({
  includeArchived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  ...pageQueryFields,
});

/**
 * Búsqueda de candidatos (`POST .../candidates/search`, lista blanca). El texto suele ser el nombre
 * o el correo de una persona externa: va en el cuerpo para que no quede en los registros de
 * peticiones (Cloud Run y Vercel guardan la URL completa). Misma paginación que la lista.
 */
export const candidateSearchSchema = z.strictObject({
  q: candidateSearchText,
  includeArchived: z.boolean().default(false),
  cursor: pageCursorSchema.optional(),
  limit: z.number().int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
});

/** Lo que recibe el servicio, venga de la lista (GET) o de la búsqueda (POST). */
export type CandidateListQuery = z.infer<typeof candidateListQuerySchema> & {
  readonly q?: string | undefined;
};

/** Conteos del panel (sin archivados): candidatos y perfiles listos. */
export const candidateSummarySchema = z.object({
  total: z.number().int().min(0),
  ready: z.number().int().min(0),
});
export type CandidateSummary = z.infer<typeof candidateSummarySchema>;

export const signedUrlSchema = z.object({ url: z.url(), expiresAt: isoDate });
export type SignedUrl = z.infer<typeof signedUrlSchema>;

// ---------- Entrevistas ----------

export const interviewStatusSchema = z.enum([
  'INVITED',
  'CONSENTED',
  'BEHAVIORAL',
  'CHALLENGE',
  'GRADING',
  'DEFENSE',
  // Modo TECHNICAL_INTERVIEW: entrevista técnica por voz en lugar de reto, calificación y defensa.
  'TECHNICAL',
  'EVALUATING',
  'COMPLETED',
  'EXPIRED',
  'CANCELLED',
]);
export type InterviewStatus = z.infer<typeof interviewStatusSchema>;

export const interviewInputSchema = z.strictObject({ jobId: id, candidateId: id });
export type InterviewInput = z.infer<typeof interviewInputSchema>;

/**
 * Decisión de contratación por entrevista (candidato + vacante). Independiente del estado de la
 * entrevista: PENDING por defecto; REJECTED es "descartar" y, si la entrevista sigue en curso, la
 * cancela (el magic link deja de funcionar). PENDING deshace la decisión (no reabre la entrevista).
 */
export const hiringDecisionSchema = z.enum(['PENDING', 'ADVANCED', 'REJECTED', 'HIRED']);
export type HiringDecision = z.infer<typeof hiringDecisionSchema>;

/** Largo máximo del motivo interno (la base tiene el mismo CHECK). */
export const DECISION_REASON_MAX = 500;

// Sin caracteres de control salvo salto de línea y tabulador (lista blanca del motivo).
// eslint-disable-next-line no-control-regex -- se buscan justo los caracteres de control.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const interviewDecisionInputSchema = z
  .strictObject({
    decision: hiringDecisionSchema,
    /** Nota interna del reclutador. Nunca se envía al candidato. */
    reason: z
      .string()
      .trim()
      .max(DECISION_REASON_MAX)
      .refine((value) => !CONTROL_CHARS.test(value), { error: 'invalid characters' })
      .optional(),
    /** Solo con REJECTED: correo breve y respetuoso al candidato (sin el motivo). */
    notifyCandidate: z.boolean().default(false),
    /**
     * Decisión que el cliente veía al pedir el cambio (opcional). Si ya no coincide con la actual
     * (otro reclutador decidió antes), la API responde 409 en vez de actuar sobre otra decisión.
     */
    expectedDecision: hiringDecisionSchema.optional(),
  })
  .refine((input) => input.decision !== 'PENDING' || !input.reason, {
    path: ['reason'],
    error: 'reason is not allowed when undoing a decision',
  })
  .refine((input) => input.decision === 'REJECTED' || !input.notifyCandidate, {
    path: ['notifyCandidate'],
    error: 'only a rejection can notify the candidate',
  });
export type InterviewDecisionInput = z.input<typeof interviewDecisionInputSchema>;
export type InterviewDecision = z.output<typeof interviewDecisionInputSchema>;

export const interviewSchema = z.object({
  id,
  jobId: id,
  candidateId: id,
  jobTitle: z.string(),
  candidateName: z.string(),
  status: interviewStatusSchema,
  linkExpiresAt: isoDate,
  consentedAt: isoDate.nullable(),
  decision: hiringDecisionSchema,
  decisionReason: z.string().nullable(),
  decidedAt: isoDate.nullable(),
  createdAt: isoDate,
  devOnlyMagicLink: z.string().optional(),
});
export type Interview = z.infer<typeof interviewSchema>;
export const interviewListSchema = pageSchema(interviewSchema);

/**
 * Carriles del tablero de entrevistas: agrupan los 11 estados en 5 fases legibles. Viven aquí
 * porque la API filtra por carril (`?lane=`) y la web pinta la franja con los mismos grupos.
 */
export const INTERVIEW_LANES = [
  { id: 'invited', statuses: ['INVITED'] },
  { id: 'consented', statuses: ['CONSENTED'] },
  {
    id: 'inProgress',
    statuses: ['BEHAVIORAL', 'CHALLENGE', 'GRADING', 'DEFENSE', 'TECHNICAL', 'EVALUATING'],
  },
  { id: 'completed', statuses: ['COMPLETED'] },
  { id: 'closed', statuses: ['EXPIRED', 'CANCELLED'] },
] as const satisfies readonly { id: string; statuses: readonly InterviewStatus[] }[];
export const interviewLaneSchema = z.enum([
  'invited',
  'consented',
  'inProgress',
  'completed',
  'closed',
]);
export type InterviewLane = z.infer<typeof interviewLaneSchema>;

export function laneStatuses(lane: InterviewLane): readonly InterviewStatus[] {
  return INTERVIEW_LANES.find((l) => l.id === lane)?.statuses ?? [];
}

/** Query de la lista de entrevistas: filtros combinables (carril, decisión, candidato, vacante). */
export const interviewListQuerySchema = z.strictObject({
  lane: interviewLaneSchema.optional(),
  decision: hiringDecisionSchema.optional(),
  candidateId: id.optional(),
  jobId: id.optional(),
  ...pageQueryFields,
});
export type InterviewListQuery = z.infer<typeof interviewListQuerySchema>;

/**
 * Conteos de entrevistas por estado y decisión (a lo más 11 x 4 filas). Con ellos la web calcula
 * los carriles, los filtros de decisión y los indicadores del panel sin bajar la lista entera.
 */
export const interviewSummarySchema = z.object({
  counts: z
    .array(
      z.object({
        status: interviewStatusSchema,
        decision: hiringDecisionSchema,
        count: z.number().int().min(0),
      }),
    )
    .max(interviewStatusSchema.options.length * hiringDecisionSchema.options.length),
});
export type InterviewSummary = z.infer<typeof interviewSummarySchema>;

/** Fila de la lista de candidatos: el candidato y la decisión de su entrevista más reciente. */
export const candidateListItemSchema = candidateSchema.extend({
  latestDecision: hiringDecisionSchema.nullable().default(null),
});
export type CandidateListItem = z.infer<typeof candidateListItemSchema>;
export const candidateListSchema = pageSchema(candidateListItemSchema);

/** Resumen de una ronda en el detalle de la entrevista (sin transcripción ni evaluación). */
export const interviewRoundSummarySchema = z.object({
  type: roundTypeSchema,
  status: roundStatusSchema,
  startedAt: isoDate.nullable(),
  endedAt: isoDate.nullable(),
  durationMs: z.number(),
  score: z.number().nullable(),
});
export type InterviewRoundSummary = z.infer<typeof interviewRoundSummarySchema>;

/** Detalle de una entrevista para la empresa: cabecera, candidato, vacante y rondas creadas. */
export const interviewDetailSchema = interviewSchema.omit({ devOnlyMagicLink: true }).extend({
  updatedAt: isoDate,
  candidate: z.object({
    id,
    name: z.string(),
    email: z.string(),
    profileStatus: profileStatusSchema,
  }),
  job: z.object({
    id,
    title: z.string(),
    level: jobLevelSchema,
    language: localeSchema,
    status: jobStatusSchema,
    evaluationMode: evaluationModeSchema.default(DEFAULT_EVALUATION_MODE),
  }),
  rounds: z.array(interviewRoundSummarySchema),
});
export type InterviewDetail = z.infer<typeof interviewDetailSchema>;

export const candidateSessionRequestSchema = z.strictObject({
  token: z.string().min(32).max(128),
});

export const consentRequestSchema = z.strictObject({
  /** Debe ser true; el texto de consentimiento mostrado se versiona. */
  accepted: z.literal(true),
  consentVersion: z.string().min(1).max(20),
});
export type ConsentRequest = z.infer<typeof consentRequestSchema>;

/** Lo que ve el candidato: sin datos internos (pesos, perfil, notas). */
export const candidateInterviewSchema = z.object({
  interviewId: id,
  status: interviewStatusSchema,
  candidateName: z.string(),
  organizationName: z.string(),
  jobTitle: z.string(),
  language: localeSchema,
  challengeMinutes: z.number(),
  /** Qué sigue a la ronda conductual: el reto (CHALLENGE) o la entrevista técnica por voz. */
  evaluationMode: evaluationModeSchema.default(DEFAULT_EVALUATION_MODE),
  behavioralPersona: z.object({ name: z.string(), avatarUrl: z.string().nullable() }),
  consentRequired: z.boolean(),
  linkExpiresAt: isoDate,
});
export type CandidateInterview = z.infer<typeof candidateInterviewSchema>;

// ---------- Máquina de estados ----------

const TERMINAL: readonly InterviewStatus[] = ['COMPLETED', 'EXPIRED', 'CANCELLED'];

/** Transiciones permitidas. Cualquier estado no terminal puede pasar a CANCELLED. */
const NEXT: Record<InterviewStatus, readonly InterviewStatus[]> = {
  INVITED: ['CONSENTED', 'EXPIRED'],
  CONSENTED: ['BEHAVIORAL', 'EXPIRED'],
  // CHALLENGE o TECHNICAL según el modo de la vacante (lo decide el servicio, no la máquina).
  BEHAVIORAL: ['CHALLENGE', 'TECHNICAL'],
  CHALLENGE: ['GRADING'],
  GRADING: ['DEFENSE'],
  DEFENSE: ['EVALUATING'],
  TECHNICAL: ['EVALUATING'],
  EVALUATING: ['COMPLETED'],
  COMPLETED: [],
  EXPIRED: [],
  CANCELLED: [],
};

export function isTerminalStatus(status: InterviewStatus): boolean {
  return TERMINAL.includes(status);
}

/** Estados en los que el candidato aún no ha hecho nada evaluable: no tiene sentido "avanzar". */
const NOT_STARTED: readonly InterviewStatus[] = ['INVITED', 'CONSENTED'];
/** Estados en los que el proceso se detuvo: ya no se puede avanzar. */
const STOPPED: readonly InterviewStatus[] = ['CANCELLED', 'EXPIRED'];

/**
 * Reglas de la decisión de contratación (la API las aplica y la web las usa para mostrar u ocultar
 * botones). Dependen de la decisión actual (`from`), la pedida (`to`) y el estado de la entrevista:
 * - Desde HIRED o REJECTED solo se puede deshacer (PENDING): para cambiar de opinión primero se
 *   deshace. Así una pestaña vieja no convierte una contratación en un descarte (con correo).
 * - PENDING (deshacer): desde cualquier decisión distinta de PENDING.
 * - REJECTED (descartar): desde PENDING o ADVANCED, en cualquier estado.
 * - ADVANCED (avanzar): solo desde PENDING, cuando el candidato ya empezó (no INVITED ni
 *   CONSENTED) y el proceso no se detuvo (ni CANCELLED ni EXPIRED); p. ej. tras una buena ronda
 *   conductual.
 * - HIRED (contratar): desde PENDING o ADVANCED, solo con la evaluación terminada (COMPLETED).
 */
export function decisionAllowed(
  from: HiringDecision,
  to: HiringDecision,
  status: InterviewStatus,
): boolean {
  if (from === to) return false;
  if (to === 'PENDING') return true;
  if (from === 'HIRED' || from === 'REJECTED') return false;
  if (to === 'HIRED') return status === 'COMPLETED';
  if (to === 'ADVANCED') {
    return from === 'PENDING' && !NOT_STARTED.includes(status) && !STOPPED.includes(status);
  }
  return true;
}

export function canTransition(from: InterviewStatus, to: InterviewStatus): boolean {
  if (to === 'CANCELLED') return !isTerminalStatus(from);
  return NEXT[from].includes(to);
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: InterviewStatus,
    readonly to: InterviewStatus,
  ) {
    super(`Invalid interview transition ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function assertTransition(from: InterviewStatus, to: InterviewStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}
