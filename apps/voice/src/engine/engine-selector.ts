import {
  GEMINI_LIVE_CAPABILITIES,
  type VoiceEvent,
  type VoiceProvider,
  type VoiceProviderCapabilities,
  type VoiceSession,
  type VoiceSessionOptions,
} from '@hiremind/ai';
import { CircuitBreaker, type CircuitBreakerOptions, type FailureKind } from './circuit-breaker.js';

export interface EngineLogger {
  log(message: string): void;
  warn(message: string): void;
}

/** Un motor de voz con su cortacircuitos (compartido por todas las conexiones de la instancia). */
export interface VoiceEngine {
  readonly provider: VoiceProvider;
  readonly breaker: CircuitBreaker;
}

export interface ConnectedEngine {
  readonly provider: VoiceProvider;
  readonly session: VoiceSession;
}

/** Ningún motor disponible (todos con el circuito abierto o fallaron al conectar). */
export class NoVoiceEngineError extends Error {
  constructor() {
    super('No voice engine available');
    this.name = 'NoVoiceEngineError';
  }
}

export function capabilitiesOf(provider: VoiceProvider): VoiceProviderCapabilities {
  return provider.capabilities ?? GEMINI_LIVE_CAPABILITIES;
}

/**
 * F7 · Selección de motor (Gemini Live primero, luego la cascada, según VOICE_ENGINE_ORDER).
 * Prueba los motores en orden saltando los que tienen el circuito abierto; si uno falla al
 * conectar, lo anota y sigue con el siguiente. Los logs llevan solo nombres de motor y estados:
 * nunca claves, prompts ni texto del candidato.
 */
export class VoiceEngineSelector {
  constructor(
    readonly engines: readonly VoiceEngine[],
    private readonly logger?: EngineLogger,
  ) {
    if (engines.length === 0) throw new Error('At least one voice engine is required');
  }

  /** Atajo: un solo motor (tests y despliegues sin cascada). */
  static single(provider: VoiceProvider, breaker?: CircuitBreakerOptions): VoiceEngineSelector {
    return new VoiceEngineSelector([{ provider, breaker: new CircuitBreaker(breaker) }]);
  }

  /** Motor principal (para logs y para el reporte cuando no se llegó a conectar ninguno). */
  get primary(): VoiceProvider {
    const first = this.engines[0];
    if (!first) throw new NoVoiceEngineError();
    return first.provider;
  }

  /**
   * Conecta el primer motor disponible. `exclude` salta el motor que acaba de fallar (cambio a
   * mitad de la ronda). `onEvent` recibe además el motor que emitió cada evento.
   */
  async connect(
    options: VoiceSessionOptions,
    onEvent: (provider: VoiceProvider, event: VoiceEvent) => void,
    exclude?: VoiceProvider,
  ): Promise<ConnectedEngine> {
    for (const engine of this.engines) {
      const { provider, breaker } = engine;
      if (provider === exclude) continue;
      if (!breaker.tryAcquire()) {
        this.logger?.warn(`voice engine ${provider.name} skipped breaker=${breaker.state}`);
        continue;
      }
      try {
        const session = await provider.connect(options, (event) => {
          onEvent(provider, event);
        });
        breaker.recordSuccess();
        return { provider, session };
      } catch {
        breaker.recordFailure('failure');
        this.logger?.warn(`voice engine ${provider.name} connect failed breaker=${breaker.state}`);
      }
    }
    throw new NoVoiceEngineError();
  }

  /** Falla a mitad de sesión: 429/cuota abre el circuito de inmediato; las caídas suman. */
  reportFailure(provider: VoiceProvider, kind: FailureKind): void {
    const engine = this.engines.find((e) => e.provider === provider);
    if (!engine) return;
    engine.breaker.recordFailure(kind);
    this.logger?.warn(
      `voice engine ${provider.name} failure kind=${kind} breaker=${engine.breaker.state}`,
    );
  }

  /** ¿Hay otro motor que se pueda intentar además de `current`? */
  hasAlternative(current: VoiceProvider): boolean {
    return this.engines.some((e) => e.provider !== current && e.breaker.state !== 'open');
  }
}
