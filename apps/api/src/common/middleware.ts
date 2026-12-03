import type { ErrorResponse } from '@hiremind/shared';
import type { NextFunction, Request, Response } from 'express';
import { tenantStorage } from '../db/tenant-context.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Rutas servidor a servidor (F3): gateway de voz (firma HMAC) y Cloud Tasks (token OIDC). No usan
 * cookies ni las llama un navegador, así que no pasan por la defensa CSRF ni exponen CORS.
 */
export function isInternalPath(url: string): boolean {
  // Sin segmentos "..": una ruta interna nunca puede apuntar a otra pública.
  return url.startsWith('/internal/') && !/\.\.|%2e/i.test(url);
}

/** Prefijo de los webhooks de terceros (F4: GitHub). Llevan firma propia, sin cookies ni Origin. */
export const WEBHOOKS_PREFIX = '/v1/webhooks/';

/** Webhook entrante (servidor a servidor, autenticado por firma HMAC, nunca por cookie). */
export function isWebhookPath(url: string): boolean {
  return url.startsWith(WEBHOOKS_PREFIX) && !/\.\.|%2e/i.test(url);
}

/**
 * Defensa CSRF adicional a SameSite: toda petición que cambia estado debe traer un Origin propio.
 * Los navegadores siempre envían Origin en POST/PUT/PATCH/DELETE; si falta, se rechaza.
 */
export function originCheck(allowed: readonly string[]) {
  const origins = new Set(allowed);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (
      SAFE_METHODS.has(req.method) ||
      isInternalPath(req.originalUrl) ||
      isWebhookPath(req.originalUrl)
    ) {
      next();
      return;
    }
    const origin = req.headers.origin;
    if (origin !== undefined && origins.has(origin)) {
      next();
      return;
    }
    const body: ErrorResponse = { error: 'forbidden', message: 'Origin not allowed' };
    res.status(403).json(body);
  };
}

/** Crea el contexto de empresa (vacío) de cada request; el AuthGuard lo completa. */
export function tenantContext(_req: Request, _res: Response, next: NextFunction): void {
  tenantStorage.run({}, () => {
    next();
  });
}

/** Las respuestas de la API (sesión, datos de empresa) nunca se guardan en cachés intermedias. */
export function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
