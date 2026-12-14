import { AnthropicProvider, type AnthropicEffort } from './anthropic.js';
import { GeminiTextProvider } from './gemini-text.js';
import type { AiRoute } from './service.js';
import type { AiTask, LlmProvider, LlmProviderId } from './types.js';

export interface LlmProvidersConfig {
  readonly geminiApiKey: string;
  readonly geminiTextModel?: string | undefined;
  /** Opcional: sin clave no se crea el proveedor de Claude (F2 no lo usa por defecto). */
  readonly anthropicApiKey?: string | undefined;
  readonly anthropicModel?: string | undefined;
  readonly anthropicEffort?: AnthropicEffort | undefined;
  /** Modelo de Claude para generar retos (por defecto DEFAULT_CHALLENGE_MODEL). */
  readonly anthropicChallengeModel?: string | undefined;
}

/**
 * Generar un reto escribe unos 30 mil tokens (historias, tests ocultos y solución de referencia):
 * con Sonnet cuesta la mitad que con Opus. Las evaluaciones siguen en el modelo principal.
 */
export const DEFAULT_CHALLENGE_MODEL = 'claude-sonnet-5-5';

export const CHALLENGE_GENERATION_TASKS = [
  'challenge_gen',
  'challenge_gen_qa',
  'challenge_gen_product',
  'challenge_gen_accounting',
  'challenge_gen_audit',
  'challenge_gen_hr',
  'challenge_gen_org_repo',
] as const satisfies readonly AiTask[];

/** Construye los proveedores reales a partir de la configuración (variables de entorno). */
export function createLlmProviders(
  config: LlmProvidersConfig,
): Partial<Record<LlmProviderId, LlmProvider>> {
  const providers: Partial<Record<LlmProviderId, LlmProvider>> = {
    gemini: new GeminiTextProvider({ apiKey: config.geminiApiKey, model: config.geminiTextModel }),
  };
  if (config.anthropicApiKey) {
    providers.anthropic = new AnthropicProvider({
      apiKey: config.anthropicApiKey,
      model: config.anthropicModel,
      effort: config.anthropicEffort,
      taskModels: Object.fromEntries(
        CHALLENGE_GENERATION_TASKS.map((task) => [
          task,
          config.anthropicChallengeModel ?? DEFAULT_CHALLENGE_MODEL,
        ]),
      ),
    });
  }
  return providers;
}

/**
 * Rutas por tarea según los proveedores disponibles. La evaluación conductual (texto de alto valor)
 * va a Claude cuando hay key, con Gemini de respaldo ante 429/cuota agotada; sin key, a Gemini.
 * La generación de retos (F4) sigue la misma ruta. Las tareas simples (CV, borrador de vacante) siguen en Gemini gratis.
 */
export function routesForProviders(
  providers: Partial<Record<LlmProviderId, LlmProvider>>,
): Partial<Record<AiTask, AiRoute>> {
  if (providers.anthropic === undefined) return {};
  const claude: AiRoute =
    providers.gemini === undefined
      ? { provider: 'anthropic' }
      : { provider: 'anthropic', fallback: 'gemini' };
  // F4: la generación de retos (HUs, tests ocultos y solución) también es texto de alto valor.
  // F4.5: los retos QA y PRODUCT son el mismo tipo de tarea (texto de alto valor); F4.5b suma
  // los escenarios de contabilidad, auditoría y RRHH (solo escenario: las filas las genera código).
  return {
    behavioral_eval: claude,
    challenge_gen: claude,
    challenge_gen_qa: claude,
    challenge_gen_product: claude,
    challenge_gen_accounting: claude,
    challenge_gen_audit: claude,
    challenge_gen_hr: claude,
    // F4.6: reto sobre el repo propio de la empresa (mismo tipo de tarea que challenge_gen).
    challenge_gen_org_repo: claude,
    // F5: code review, rúbricas y emparejado de BUGS.md (evaluaciones de alto valor).
    code_review: claude,
    grade_product: claude,
    grade_hr: claude,
    grade_case_writing: claude,
    match_bug_report: claude,
    // F6: banco de la defensa y su evaluación (otro modelo que el entrevistador de Gemini Live).
    defense_bank: claude,
    defense_eval: claude,
    // Modo TECHNICAL_INTERVIEW: las preguntas (instrumento de evaluación igual para todos, como
    // las HUs y los tests) y su evaluación son texto de alto valor.
    technical_questions: claude,
    technical_eval: claude,
    // F7: veredicto y resumen para el candidato (texto de alto valor sobre toda la entrevista).
    report_verdict: claude,
    candidate_feedback: claude,
  };
}
