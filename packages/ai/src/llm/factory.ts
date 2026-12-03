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
}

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
    });
  }
  return providers;
}

/**
 * Rutas por tarea según los proveedores disponibles. La evaluación conductual (texto de alto valor)
 * va a Claude cuando hay key, con Gemini de respaldo ante 429/cuota agotada; sin key, a Gemini.
 * Las tareas simples (CV, borrador de vacante) siguen en Gemini gratis.
 */
export function routesForProviders(
  providers: Partial<Record<LlmProviderId, LlmProvider>>,
): Partial<Record<AiTask, AiRoute>> {
  if (providers.anthropic === undefined) return {};
  return {
    behavioral_eval:
      providers.gemini === undefined
        ? { provider: 'anthropic' }
        : { provider: 'anthropic', fallback: 'gemini' },
  };
}
