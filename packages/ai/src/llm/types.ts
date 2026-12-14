import type { z } from 'zod';

/**
 * Capa de texto intercambiable (F2). La API solo depende de estas interfaces; los proveedores
 * concretos (Gemini gratis, Claude de pago) viven detrás y se eligen por tarea en el router.
 */

/** Tareas con IA. Cada una tiene un proveedor por defecto y un prompt versionado. */
export type AiTask =
  | 'cv_profile'
  | 'job_draft'
  | 'behavioral_eval'
  | 'challenge_gen'
  // F4.5: reto QA (app con fallas sembradas) y caso de Product Owner.
  | 'challenge_gen_qa'
  | 'challenge_gen_product'
  // F4.5b: escenarios de contabilidad y auditoría (CASE) y caso de RRHH (DELIVERABLE).
  | 'challenge_gen_accounting'
  | 'challenge_gen_audit'
  | 'challenge_gen_hr'
  // F4.6: reto sobre el repo propio de la empresa (HUs, tests ocultos y referencia sobre su código).
  | 'challenge_gen_org_repo'
  // F5: calificación (code review, rúbricas de entregables y casos, BUGS.md de QA).
  | 'code_review'
  | 'grade_product'
  | 'grade_hr'
  | 'grade_case_writing'
  | 'match_bug_report'
  // F6: banco de preguntas y evaluación de la defensa por voz.
  | 'defense_bank'
  | 'defense_eval'
  // Modo TECHNICAL_INTERVIEW: preguntas fijas de la vacante y evaluación de la entrevista técnica.
  | 'technical_questions'
  | 'technical_eval'
  // F7: veredicto del informe y resumen para el candidato.
  | 'report_verdict'
  | 'candidate_feedback'
  // Cuentas de candidato: propuesta de perfil desde el CV (público: solo Gemini gratis, con
  // cuotas por cuenta, por IP y tope global diario).
  | 'candidate_profile_import'
  // Borrador de las preguntas técnicas cortas de la ronda conductual (texto barato: Gemini gratis).
  | 'behavioral_questions';

export type LlmProviderId = 'gemini' | 'anthropic' | 'fake';

/** Petición de salida estructurada: el resultado SIEMPRE se valida con el esquema Zod. */
export interface StructuredRequest<T> {
  readonly task: AiTask;
  /** `id@version` del prompt usado; se guarda en AiCall y en lo que se evalúe. */
  readonly promptRef: string;
  readonly system: string;
  readonly user: string;
  /** Documento adjunto opcional (p. ej. el PDF del CV). */
  readonly document?: { readonly mimeType: 'application/pdf'; readonly data: Uint8Array };
  readonly schema: z.ZodType<T>;
  readonly maxOutputTokens?: number;
  /**
   * Timeout propio de la tarea (ms). Las evaluaciones largas (transcripción completa) necesitan
   * más que el default del servicio; nunca menos.
   */
  readonly timeoutMs?: number;
  /** Esfuerzo de razonamiento sugerido (Claude lo usa como `effort`; Gemini lo ignora). */
  readonly reasoning?: 'low' | 'medium' | 'high';
  /**
   * Reintentos ante salida inválida para esta tarea (por defecto, los del servicio). La
   * generación de retos usa 0: su procesador ya regenera con feedback y cada intento es caro.
   */
  readonly maxInvalidOutputRetries?: number;
}

export interface LlmUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface StructuredResult<T> {
  readonly data: T;
  readonly provider: LlmProviderId;
  readonly model: string;
  readonly usage: LlmUsage;
  readonly latencyMs: number;
  /** Intentos usados (1 = a la primera); un JSON inválido cuenta como intento fallido. */
  readonly attempts: number;
}

/** Opciones por llamada: el servicio pasa una señal que se aborta al vencer el timeout. */
export interface LlmCallOptions {
  readonly signal?: AbortSignal | undefined;
}

export interface LlmProvider {
  readonly id: LlmProviderId;
  readonly model: string;
  generateStructured<T>(
    request: StructuredRequest<T>,
    options?: LlmCallOptions,
  ): Promise<StructuredResult<T>>;
}

/** Registro de cada llamada (tabla AiCall). Lo implementa la API con Prisma. */
export interface AiCallRecord {
  readonly organizationId: string | null;
  readonly task: AiTask;
  readonly provider: LlmProviderId;
  readonly model: string;
  readonly promptRef: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly latencyMs: number;
  readonly success: boolean;
  /** Código de error controlado (nunca el mensaje crudo: puede traer PII). */
  readonly errorCode: AiErrorCode | null;
  /**
   * F5: id opaco que agrupa las llamadas de un mismo proceso (p. ej. `grade:<id>`), para que lo
   * evaluado guarde los ids de sus AiCall. Sin PII.
   */
  readonly correlationId?: string | null | undefined;
  /** Vacante y entrevista a las que se atribuye el gasto (ids opacos, sin FK; opcionales). */
  readonly jobId?: string | null | undefined;
  readonly interviewId?: string | null | undefined;
}

/** Contexto de una llamada: empresa (cuota, RLS) y correlación opcional (F5). */
export interface AiRunContext {
  readonly organizationId: string | null;
  readonly correlationId?: string | undefined;
  /** Atribución del gasto: solo lo que el llamador ya conoce, sin consultas extra. */
  readonly jobId?: string | undefined;
  readonly interviewId?: string | undefined;
}

export interface AiCallRecorder {
  record(call: AiCallRecord): Promise<void>;
  /** Gasto acumulado del mes en curso (USD) para el tope global de la app. */
  monthToDateCostUsd(): Promise<number>;
}

export type AiErrorCode =
  'invalid_output' | 'quota_exceeded' | 'budget_exceeded' | 'provider_unavailable' | 'timeout';

/** Error controlado: la API lo traduce a 429/503 sin filtrar detalles del proveedor. */
export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

/** Fachada que usa la API: elige proveedor por tarea, aplica tope, cortacircuitos y registra. */
export interface AiService {
  run<T>(request: StructuredRequest<T>, context: AiRunContext): Promise<T>;
  /**
   * Igual que `run`, pero dice qué proveedor y modelo respondieron (las evaluaciones lo guardan
   * junto con la versión del prompt).
   */
  runDetailed<T>(request: StructuredRequest<T>, context: AiRunContext): Promise<AiRunResult<T>>;
}

export interface AiRunResult<T> {
  readonly data: T;
  readonly provider: LlmProviderId;
  readonly model: string;
}
