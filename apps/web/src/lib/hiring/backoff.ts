export interface BackoffOptions {
  readonly initialMs?: number;
  readonly factor?: number;
  readonly maxDelayMs?: number;
  /** Tiempo total tras el cual se deja de consultar. */
  readonly budgetMs?: number;
}

/**
 * Esperas de un sondeo con retroceso exponencial (1 s, 2 s, 4 s... hasta 15 s) que se detiene al
 * agotar el presupuesto (2 min por defecto). Pura: la usa el detalle de candidato mientras el
 * perfil está PENDING y se prueba sin temporizadores.
 */
export function backoffDelays(options: BackoffOptions = {}): number[] {
  const { initialMs = 1000, factor = 2, maxDelayMs = 15_000, budgetMs = 120_000 } = options;
  const delays: number[] = [];
  let elapsed = 0;
  let next = initialMs;
  while (elapsed + next <= budgetMs) {
    delays.push(next);
    elapsed += next;
    next = Math.min(maxDelayMs, next * factor);
  }
  return delays;
}
