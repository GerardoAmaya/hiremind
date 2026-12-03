/**
 * Limitador de tasa detrás de una interfaz: hoy en memoria (una instancia), en F8 Redis
 * para compartir contadores entre réplicas de Cloud Run.
 */
export interface RateLimitRule {
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export abstract class RateLimiter {
  /** Cuenta un intento y dice si sigue dentro del límite. */
  abstract hit(key: string, rule: RateLimitRule): Promise<RateLimitResult>;
  /** Consulta sin contar (p. ej. bloqueo tras intentos fallidos). */
  abstract check(key: string, rule: RateLimitRule): Promise<RateLimitResult>;
  /** Olvida la clave (p. ej. tras un login exitoso). */
  abstract reset(key: string): Promise<void>;
}

interface Window {
  count: number;
  resetAt: number;
}

/** Ventana fija en memoria, con tope de claves para no crecer sin límite. */
export class InMemoryRateLimiter extends RateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 50_000,
  ) {
    super();
  }

  private current(key: string): Window | undefined {
    const window = this.windows.get(key);
    if (window === undefined) return undefined;
    if (window.resetAt <= this.now()) {
      this.windows.delete(key);
      return undefined;
    }
    return window;
  }

  private result(window: Window | undefined, rule: RateLimitRule): RateLimitResult {
    const count = window?.count ?? 0;
    const allowed = count <= rule.limit;
    const retryAfterSeconds =
      allowed || window === undefined ? 0 : Math.ceil((window.resetAt - this.now()) / 1000);
    return { allowed, retryAfterSeconds };
  }

  hit(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
    let window = this.current(key);
    if (window === undefined) {
      if (this.windows.size >= this.maxKeys) this.evictExpired();
      window = { count: 0, resetAt: this.now() + rule.windowSeconds * 1000 };
      this.windows.set(key, window);
    }
    window.count += 1;
    return Promise.resolve(this.result(window, rule));
  }

  check(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
    const window = this.current(key);
    // Bloqueado si ya alcanzó el límite: el próximo intento lo superaría.
    if (window !== undefined && window.count >= rule.limit) {
      return Promise.resolve({
        allowed: false,
        retryAfterSeconds: Math.ceil((window.resetAt - this.now()) / 1000),
      });
    }
    return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
  }

  reset(key: string): Promise<void> {
    this.windows.delete(key);
    return Promise.resolve();
  }

  private evictExpired(): void {
    const now = this.now();
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
    // Si todo sigue vigente, se descarta la clave más antigua (Map conserva el orden de inserción).
    if (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next();
      if (oldest.done !== true) this.windows.delete(oldest.value);
    }
  }
}

/** Sin límites: solo para tests que no prueban el limitador. */
export class NoopRateLimiter extends RateLimiter {
  hit(): Promise<RateLimitResult> {
    return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
  }
  check(): Promise<RateLimitResult> {
    return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
  }
  reset(): Promise<void> {
    return Promise.resolve();
  }
}
