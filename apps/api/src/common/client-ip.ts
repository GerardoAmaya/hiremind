import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
import type { ApiEnv } from '@hiremind/shared';

/** Cabeceras que agrega el proxy de la web (Vercel) al reenviar /api/*. */
export const EDGE_SECRET_HEADER = 'x-hm-edge';
export const EDGE_CLIENT_IP_HEADER = 'x-hm-client-ip';

export interface ClientIpOptions {
  /** Secreto compartido con el proxy de la web. Sin él, nunca se cree en x-hm-client-ip. */
  edgeSecret?: string | undefined;
  /** true detrás de Cloud Run: su front end agrega la IP real al FINAL de X-Forwarded-For. */
  trustProxy: boolean;
}

/** Opciones a partir del entorno: todo uso de la IP en la API pasa por aquí. */
export function clientIpOptions(
  env: Pick<ApiEnv, 'EDGE_PROXY_SECRET' | 'TRUST_PROXY_HOPS'>,
): ClientIpOptions {
  return { edgeSecret: env.EDGE_PROXY_SECRET, trustProxy: env.TRUST_PROXY_HOPS > 0 };
}

/** Subconjunto de la petición que hace falta (Express o Node puro). */
export interface ClientIpRequest {
  headers: IncomingHttpHeaders;
  socket?: { remoteAddress?: string | undefined } | undefined;
}

/**
 * IP del cliente: ÚNICO punto de la API que la calcula (rate limits, auditoría...).
 *
 * 1. Si la petición trae x-hm-edge con el secreto correcto (comparación en tiempo constante),
 *    viene del proxy de la web: se usa x-hm-client-ip, la IP que vio Vercel, solo si es una IP.
 * 2. Si no, la URL de Cloud Run es pública y cualquiera puede mandar X-Forwarded-For: se confía
 *    solo en la ÚLTIMA entrada (la agrega el front end de Cloud Run); las anteriores las controla
 *    el cliente. Sin proxy de confianza, la IP del socket.
 */
export function clientIp(req: ClientIpRequest, options: ClientIpOptions): string {
  if (
    options.edgeSecret &&
    isValidEdgeSecret(header(req, EDGE_SECRET_HEADER), options.edgeSecret)
  ) {
    const forwarded = normalizeIp(header(req, EDGE_CLIENT_IP_HEADER));
    if (forwarded !== undefined) return forwarded;
    // Secreto válido pero IP ausente o malformada: se cae al salto de Cloud Run (la IP de Vercel).
  }
  if (options.trustProxy) {
    const last = header(req, 'x-forwarded-for')?.split(',').at(-1);
    const ip = normalizeIp(last);
    if (ip !== undefined) return ip;
  }
  return normalizeIp(req.socket?.remoteAddress) ?? 'unknown';
}

/** Compara en tiempo constante; los hashes igualan la longitud para timingSafeEqual. */
export function isValidEdgeSecret(received: string | undefined, expected: string): boolean {
  if (received === undefined || received.length === 0) return false;
  const a = createHash('sha256').update(received).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Lista blanca: solo una IPv4/IPv6 literal. Las IPv4 mapeadas en IPv6 se reducen a IPv4. */
export function normalizeIp(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 45 || isIP(trimmed) === 0) return undefined;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed);
  return mapped?.[1] ?? trimmed.toLowerCase();
}

/**
 * Clave de rate limit para una IP. Una IPv6 se agrupa por su prefijo /64: un solo equipo suele
 * tener la /64 entera y podría rotar direcciones para saltarse un límite por dirección exacta.
 * Las IPv4 (y 'unknown') se devuelven tal cual.
 */
export function ipRateKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [head = '', tail = ''] = ip.toLowerCase().split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === '' ? [] : tail.split(':');
  // Sin '::' la dirección ya trae sus 8 grupos; con '::' se rellena con ceros en medio.
  const groups = ip.includes('::')
    ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
    : left;
  const prefix = groups
    .slice(0, 4)
    .map((group) => (group === '' ? '0' : group.replace(/^0+(?=.)/, '')));
  return `${prefix.join(':')}::/64`;
}

// Una cabecera repetida llega como lista: se une como haría Node, y normalizeIp la rechaza.
function header(req: ClientIpRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join(', ') : value;
}
