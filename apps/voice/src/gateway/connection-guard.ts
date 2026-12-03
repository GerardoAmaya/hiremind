import type { IncomingMessage } from 'node:http';

/** Solo orígenes propios pueden abrir el WebSocket (anti CSWSH). */
export function isAllowedOrigin(origin: string | undefined, allowed: readonly string[]): boolean {
  if (!origin) return false;
  return allowed.includes(origin);
}

/**
 * IP del cliente. Detrás de Cloud Run, el balanceador agrega la IP real al final de
 * X-Forwarded-For; las entradas anteriores las controla el cliente y no son confiables.
 */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (trustProxy && typeof forwarded === 'string') {
    const parts = forwarded
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const last = parts.at(-1);
    if (last) return last;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/** Límite de conexiones simultáneas y de nuevas conexiones por minuto, por IP. */
export class ConnectionRateLimiter {
  private readonly active = new Map<string, number>();
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly maxConcurrent: number,
    private readonly maxPerMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  tryAcquire(ip: string): boolean {
    const now = this.now();
    const windowStart = now - 60_000;
    const hits = (this.recent.get(ip) ?? []).filter((t) => t > windowStart);
    const concurrent = this.active.get(ip) ?? 0;
    if (concurrent >= this.maxConcurrent || hits.length >= this.maxPerMinute) {
      this.recent.set(ip, hits);
      return false;
    }
    hits.push(now);
    this.recent.set(ip, hits);
    this.active.set(ip, concurrent + 1);
    return true;
  }

  release(ip: string): void {
    const concurrent = (this.active.get(ip) ?? 1) - 1;
    if (concurrent <= 0) this.active.delete(ip);
    else this.active.set(ip, concurrent);
  }
}
