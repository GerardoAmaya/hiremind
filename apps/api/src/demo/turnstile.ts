import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';

/** URL fija de Cloudflare: nunca se hace fetch a una URL que venga del cliente (anti-SSRF). */
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TIMEOUT_MS = 5_000;

const siteverifySchema = z.object({ success: z.boolean() });

/**
 * Verificación de Cloudflare Turnstile (capa gratuita) para POST /v1/demo/start. Solo se usa si
 * la API tiene TURNSTILE_SECRET_KEY; los tests la reemplazan por un doble (sin red).
 */
@Injectable()
export class TurnstileVerifier {
  private readonly logger = new Logger('Turnstile');

  async verify(secret: string, token: string, ip: string): Promise<boolean> {
    try {
      const body = new URLSearchParams({ secret, response: token, remoteip: ip });
      const res = await fetch(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
      });
      if (!res.ok) return false;
      const parsed = siteverifySchema.safeParse(await res.json());
      return parsed.success && parsed.data.success;
    } catch (error) {
      // Falla cerrada: sin verificación no se crea la demo. Sin el token ni la IP en el log.
      this.logger.warn(
        `Turnstile verification failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
      return false;
    }
  }
}
