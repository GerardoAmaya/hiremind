import { createHmac } from 'node:crypto';

/**
 * Firma de las rutas internas gateway -> API (ver INTERNAL_SIGNATURE_HEADER en @hiremind/shared):
 *   t=<unix segundos>,v1=<hex HMAC-SHA256(secreto, `${t}.${rawBody}`)>
 * Se firma el cuerpo EXACTO que se envía, por eso se serializa una sola vez.
 */
export function signInternalRequest(secret: string, rawBody: string, unixSeconds: number): string {
  const t = Math.floor(unixSeconds);
  const v1 = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${v1}`;
}
