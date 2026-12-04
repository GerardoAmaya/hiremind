/**
 * Cortacircuitos por proveedor de voz, compartido por todas las conexiones de la instancia.
 * - closed: se usa normalmente.
 * - open: no se intenta (cuota agotada o fallos repetidos) hasta que vence la espera.
 * - half_open: vencida la espera, se deja pasar UN intento de prueba; si va bien, se cierra.
 */
export type BreakerState = 'closed' | 'open' | 'half_open';
export type FailureKind = 'quota' | 'failure';

export interface CircuitBreakerOptions {
  /** Fallos (conexión o caídas) dentro de la ventana que abren el circuito. */
  readonly failureThreshold?: number;
  readonly windowMs?: number;
  /** Espera tras fallos repetidos. */
  readonly cooldownMs?: number;
  /** Espera tras un 429 / cuota agotada (más larga: la cuota no vuelve en segundos). */
  readonly quotaCooldownMs?: number;
  readonly now?: () => number;
}

export class CircuitBreaker {
  private failures: number[] = [];
  private openUntil = 0;
  private trialInFlight = false;
  private readonly threshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private readonly quotaCooldownMs: number;
  private readonly now: () => number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.threshold = options.failureThreshold ?? 3;
    this.windowMs = options.windowMs ?? 5 * 60_000;
    this.cooldownMs = options.cooldownMs ?? 2 * 60_000;
    this.quotaCooldownMs = options.quotaCooldownMs ?? 10 * 60_000;
    this.now = options.now ?? Date.now;
  }

  get state(): BreakerState {
    if (this.openUntil === 0) return 'closed';
    return this.now() < this.openUntil ? 'open' : 'half_open';
  }

  /** ¿Se puede intentar? En half_open solo un intento a la vez. */
  tryAcquire(): boolean {
    const state = this.state;
    if (state === 'closed') return true;
    if (state === 'open' || this.trialInFlight) return false;
    this.trialInFlight = true;
    return true;
  }

  /**
   * Conexión lograda: cierra el circuito. No borra los fallos recientes: así las caídas repetidas
   * (conecta, se cae, reconecta...) siguen sumando dentro de la ventana.
   */
  recordSuccess(): void {
    this.openUntil = 0;
    this.trialInFlight = false;
  }

  recordFailure(kind: FailureKind): void {
    const t = this.now();
    this.trialInFlight = false;
    if (kind === 'quota') {
      this.openUntil = t + this.quotaCooldownMs;
      this.failures = [];
      return;
    }
    // Un intento de prueba fallido vuelve a abrir de inmediato.
    if (this.openUntil !== 0) {
      this.openUntil = t + this.cooldownMs;
      return;
    }
    this.failures = this.failures.filter((at) => t - at < this.windowMs);
    this.failures.push(t);
    if (this.failures.length >= this.threshold) {
      this.openUntil = t + this.cooldownMs;
      this.failures = [];
    }
  }
}
