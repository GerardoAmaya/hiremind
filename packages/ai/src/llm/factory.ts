import { AnthropicProvider, type AnthropicEffort } from './anthropic.js';
import { GeminiTextProvider } from './gemini-text.js';
import type { LlmProvider, LlmProviderId } from './types.js';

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
