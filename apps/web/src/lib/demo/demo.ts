import type { ApiErrorCode } from '@/lib/api/errors';

/** Segundos que faltan hasta `expiresAt` (nunca negativos; fecha inválida = 0). */
export function secondsUntil(expiresAt: string, now: number): number {
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.floor((end - now) / 1000));
}

/** 6125 -> "1:42:05"; 125 -> "02:05". */
export function formatRemaining(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Qué decirle al visitante cuando el demo no arranca. Todas ofrecen la entrevista de ejemplo
 * pregrabada como alternativa; solo `retry` sugiere volver a intentar ya.
 */
export type DemoStartProblem =
  | 'quota' // 429 demo_quota_exceeded: demos por IP y día agotadas
  | 'rateLimited' // 429 genérico del rate limit
  | 'capacity' // 503 demo_capacity_reached: tope global del día
  | 'disabled' // 404: demo apagado en el servidor
  | 'captcha' // 400 captcha_failed
  | 'retry'; // red, 5xx o respuesta inesperada

export function demoStartProblem(code: ApiErrorCode): DemoStartProblem {
  switch (code) {
    case 'demo_quota_exceeded':
      return 'quota';
    case 'rate_limited':
      return 'rateLimited';
    case 'demo_capacity_reached':
      return 'capacity';
    case 'not_found':
      return 'disabled';
    case 'captcha_failed':
      return 'captcha';
    default:
      return 'retry';
  }
}

/** Clave de sessionStorage para recordar que el banner del demo se plegó (por empresa). */
export function bannerCollapsedKey(organizationId: string): string {
  return `hm.demo.banner:${organizationId}`;
}

/** Ruta del candidato que devuelve la API: solo `/i/<token>` del mismo origen. */
export function isSafeCandidatePath(path: string): boolean {
  return /^\/i\/[A-Za-z0-9_-]{32,128}$/.test(path);
}
