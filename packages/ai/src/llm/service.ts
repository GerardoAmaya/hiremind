import { estimateCostUsd } from './pricing.js';
import { ProviderError, type ProviderErrorKind, ZERO_USAGE } from './provider-error.js';
import {
  AiError,
  type AiCallRecorder,
  type AiErrorCode,
  type AiRunContext,
  type AiRunResult,
  type AiService,
  type AiTask,
  type LlmProvider,
  type LlmProviderId,
  type LlmUsage,
  type StructuredRequest,
} from './types.js';

/** Proveedor principal de una tarea y, opcionalmente, el de respaldo ante 429/cuota. */
export interface AiRoute {
  readonly provider: LlmProviderId;
  readonly fallback?: LlmProviderId | undefined;
}

/** Logger mínimo (Nest Logger o console lo cumplen). Solo recibe mensajes fijos, sin PII. */
export interface AiLogger {
  warn(message: string): void;
}

export interface AiServiceOptions {
  /** Proveedores disponibles; cada ruta debe apuntar a uno presente. */
  readonly providers: Partial<Record<LlmProviderId, LlmProvider>>;
  readonly recorder: AiCallRecorder;
  /** Tope mensual global de la app en USD (> 0). Al 80% avisa, al 100% corta. */
  readonly monthlyBudgetUsd: number;
  /** Rutas por tarea; por defecto todas van a Gemini (gratis) sin respaldo. */
  readonly routes?: Partial<Record<AiTask, AiRoute>> | undefined;
  /** Timeout por llamada al proveedor (ms). Por defecto 30 s. */
  readonly timeoutMs?: number | undefined;
  /** Reintentos extra ante salida inválida. Por defecto 2 (3 intentos en total). */
  readonly maxInvalidOutputRetries?: number | undefined;
  /** Tiempo que el cortacircuitos queda abierto tras un 429 (ms). Por defecto 60 s. */
  readonly circuitBreakerCooldownMs?: number | undefined;
  readonly logger?: AiLogger | undefined;
  /** Reloj inyectable para tests. */
  readonly now?: (() => number) | undefined;
}

export const DEFAULT_AI_ROUTES: Readonly<Record<AiTask, AiRoute>> = {
  cv_profile: { provider: 'gemini' },
  job_draft: { provider: 'gemini' },
  behavioral_eval: { provider: 'gemini' },
  challenge_gen: { provider: 'gemini' },
  challenge_gen_qa: { provider: 'gemini' },
  challenge_gen_product: { provider: 'gemini' },
  challenge_gen_accounting: { provider: 'gemini' },
  challenge_gen_audit: { provider: 'gemini' },
  challenge_gen_hr: { provider: 'gemini' },
  challenge_gen_org_repo: { provider: 'gemini' },
  code_review: { provider: 'gemini' },
  grade_product: { provider: 'gemini' },
  grade_hr: { provider: 'gemini' },
  grade_case_writing: { provider: 'gemini' },
  match_bug_report: { provider: 'gemini' },
  defense_bank: { provider: 'gemini' },
  defense_eval: { provider: 'gemini' },
  technical_questions: { provider: 'gemini' },
  technical_eval: { provider: 'gemini' },
  report_verdict: { provider: 'gemini' },
  candidate_feedback: { provider: 'gemini' },
  // Nunca va a Claude (routesForProviders no la lista): la usa el público con su propia cuota.
  candidate_profile_import: { provider: 'gemini' },
  // Borrador barato para el reclutador (que lo revisa): nunca va a Claude.
  behavioral_questions: { provider: 'gemini' },
};

export const DEFAULT_AI_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_INVALID_OUTPUT_RETRIES = 2;
export const DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS = 60_000;
/** Fracción del tope a partir de la cual se avisa. */
export const BUDGET_WARNING_RATIO = 0.8;

const ERROR_CODE: Record<ProviderErrorKind, AiErrorCode> = {
  invalid_output: 'invalid_output',
  rate_limited: 'quota_exceeded',
  unavailable: 'provider_unavailable',
  timeout: 'timeout',
};

// Mensajes fijos hacia la API: nunca se propaga el texto del proveedor.
const ERROR_MESSAGE: Record<AiErrorCode, string> = {
  invalid_output: 'AI returned an invalid response',
  quota_exceeded: 'AI provider quota exceeded',
  budget_exceeded: 'Monthly AI budget exceeded',
  provider_unavailable: 'AI provider unavailable',
  timeout: 'AI provider timed out',
};

function aiError(code: AiErrorCode): AiError {
  return new AiError(code, ERROR_MESSAGE[code]);
}

type Attempt<T> = { ok: true; data: T; model: string } | { ok: false; kind: ProviderErrorKind };

class DefaultAiService implements AiService {
  private readonly routes: Readonly<Record<AiTask, AiRoute>>;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly cooldownMs: number;
  private readonly logger: AiLogger;
  private readonly now: () => number;
  /** Proveedor -> instante (ms) hasta el que el cortacircuitos sigue abierto. */
  private readonly openUntil = new Map<LlmProviderId, number>();
  /** Mes (YYYY-MM) en que ya se avisó del 80%, para avisar una sola vez. */
  private warnedMonth: string | null = null;

  constructor(private readonly options: AiServiceOptions) {
    if (!(options.monthlyBudgetUsd > 0)) throw new Error('monthlyBudgetUsd must be > 0');
    this.routes = { ...DEFAULT_AI_ROUTES, ...options.routes };
    for (const route of Object.values(this.routes)) {
      for (const id of [route.provider, route.fallback]) {
        if (id !== undefined && !options.providers[id]) {
          throw new Error(`AI route points to a missing provider: ${id}`);
        }
      }
    }
    this.timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
    this.maxRetries = options.maxInvalidOutputRetries ?? DEFAULT_MAX_INVALID_OUTPUT_RETRIES;
    this.cooldownMs = options.circuitBreakerCooldownMs ?? DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS;
    this.logger = options.logger ?? console;
    this.now = options.now ?? Date.now;
  }

  async run<T>(request: StructuredRequest<T>, context: AiRunContext): Promise<T> {
    return (await this.runDetailed(request, context)).data;
  }

  async runDetailed<T>(
    request: StructuredRequest<T>,
    context: AiRunContext,
  ): Promise<AiRunResult<T>> {
    const route = this.routes[request.task];
    const candidates = [route.provider];
    if (route.fallback !== undefined && route.fallback !== route.provider) {
      candidates.push(route.fallback);
    }

    for (const id of candidates) {
      if (this.isOpen(id)) continue;
      // Validado en el constructor: la ruta solo apunta a proveedores presentes.
      const provider = this.options.providers[id] as LlmProvider;
      try {
        return await this.runWithRetries(provider, request, context);
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'rate_limited') {
          // 429/cuota: abre el cortacircuitos y pasa al respaldo si lo hay.
          this.openUntil.set(id, this.now() + this.cooldownMs);
          continue;
        }
        throw error;
      }
    }
    throw aiError('quota_exceeded');
  }

  /** Estado del cortacircuitos (útil para health checks y tests). */
  isOpen(id: LlmProviderId): boolean {
    const until = this.openUntil.get(id);
    if (until === undefined) return false;
    if (this.now() >= until) {
      this.openUntil.delete(id);
      return false;
    }
    return true;
  }

  private async runWithRetries<T>(
    provider: LlmProvider,
    request: StructuredRequest<T>,
    context: AiRunContext,
  ): Promise<AiRunResult<T>> {
    const maxRetries = request.maxInvalidOutputRetries ?? this.maxRetries;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      await this.checkBudget();
      const result = await this.callOnce(provider, request, context);
      if (result.ok) return { data: result.data, provider: provider.id, model: result.model };
      switch (result.kind) {
        case 'invalid_output':
          continue;
        case 'rate_limited':
          throw new ProviderError('rate_limited');
        default:
          throw aiError(ERROR_CODE[result.kind]);
      }
    }
    throw aiError('invalid_output');
  }

  private async checkBudget(): Promise<void> {
    let spent: number;
    try {
      spent = await this.options.recorder.monthToDateCostUsd();
    } catch {
      // Si no se puede leer el gasto, se corta (fail closed): el tope es una garantía de costo.
      throw aiError('provider_unavailable');
    }
    const budget = this.options.monthlyBudgetUsd;
    if (spent >= budget) throw aiError('budget_exceeded');
    if (spent >= budget * BUDGET_WARNING_RATIO) {
      const month = new Date(this.now()).toISOString().slice(0, 7);
      if (this.warnedMonth !== month) {
        this.warnedMonth = month;
        const percent = Math.floor((spent / budget) * 100);
        this.logger.warn(`AI monthly budget at ${percent}% of the limit`);
      }
    }
  }

  private async callOnce<T>(
    provider: LlmProvider,
    request: StructuredRequest<T>,
    context: AiRunContext,
  ): Promise<Attempt<T>> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Garantiza el timeout aunque el proveedor ignore la señal.
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => {
          controller.abort();
          reject(new ProviderError('timeout'));
        },
        Math.max(this.timeoutMs, request.timeoutMs ?? 0),
      );
    });
    const started = this.now();
    try {
      const result = await Promise.race([
        provider.generateStructured(request, { signal: controller.signal }),
        timeout,
      ]);
      const parsed = request.schema.safeParse(result.data);
      const success = parsed.success;
      await this.record(provider.id, result.model, request, context, {
        usage: result.usage,
        latencyMs: this.now() - started,
        errorCode: success ? null : 'invalid_output',
      });
      return parsed.success
        ? { ok: true, data: parsed.data, model: result.model }
        : { ok: false, kind: 'invalid_output' };
    } catch (error) {
      const providerError =
        error instanceof ProviderError ? error : new ProviderError('unavailable');
      await this.record(provider.id, provider.model, request, context, {
        usage: providerError.usage ?? ZERO_USAGE,
        latencyMs: this.now() - started,
        errorCode: ERROR_CODE[providerError.kind],
      });
      return { ok: false, kind: providerError.kind };
    } finally {
      clearTimeout(timer);
    }
  }

  private async record(
    provider: LlmProviderId,
    model: string,
    request: StructuredRequest<unknown>,
    context: AiRunContext,
    outcome: { usage: LlmUsage; latencyMs: number; errorCode: AiErrorCode | null },
  ): Promise<void> {
    try {
      await this.options.recorder.record({
        organizationId: context.organizationId,
        task: request.task,
        provider,
        model,
        promptRef: request.promptRef,
        inputTokens: outcome.usage.inputTokens,
        outputTokens: outcome.usage.outputTokens,
        costUsd: estimateCostUsd(provider, model, outcome.usage),
        latencyMs: outcome.latencyMs,
        success: outcome.errorCode === null,
        errorCode: outcome.errorCode,
        correlationId: context.correlationId ?? null,
        jobId: context.jobId ?? null,
        interviewId: context.interviewId ?? null,
      });
    } catch {
      // Registrar no debe tumbar la petición; el aviso no lleva datos de la llamada.
      this.logger.warn('Failed to record AI call');
    }
  }
}

/** Crea la fachada de IA: router por tarea, validación Zod, tope mensual y cortacircuitos. */
export function createAiService(options: AiServiceOptions): AiService & {
  isOpen(id: LlmProviderId): boolean;
} {
  return new DefaultAiService(options);
}
