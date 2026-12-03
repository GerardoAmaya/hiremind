/**
 * Cabeceras que el proxy de la web agrega a /api/* antes de que next.config lo reescriba hacia la
 * API. La API solo cree en x-hm-client-ip si x-hm-edge trae el secreto compartido.
 */
export const EDGE_SECRET_HEADER = 'x-hm-edge';
export const EDGE_CLIENT_IP_HEADER = 'x-hm-client-ip';
const RESERVED_PREFIX = 'x-hm-';

// Mismo mínimo que el esquema de entorno: un secreto corto se trata como no configurado.
const MIN_SECRET_LENGTH = 32;

export interface EdgeHeaderOptions {
  /** EDGE_PROXY_SECRET (solo servidor). Sin él no se agrega nada, solo se limpia. */
  secret: string | undefined;
  /**
   * true en Vercel: allí x-real-ip lo pone y sobrescribe la plataforma con la IP que vio, así que el
   * cliente no puede elegirlo. Fuera de Vercel (next start local) lo podría mandar el cliente.
   */
  onVercel: boolean;
}

/**
 * Copia las cabeceras del navegador para reenviarlas a la API. Siempre borra cualquier x-hm-*
 * que mande el cliente (no puede inyectar las nuestras); luego, con secreto y en Vercel, agrega
 * x-hm-edge y la IP real del cliente.
 */
export function apiRequestHeaders(incoming: Headers, options: EdgeHeaderOptions): Headers {
  const headers = new Headers(incoming);
  for (const name of [...headers.keys()]) {
    if (name.toLowerCase().startsWith(RESERVED_PREFIX)) headers.delete(name);
  }
  const secret = options.secret;
  if (!options.onVercel || secret === undefined || secret.length < MIN_SECRET_LENGTH) {
    return headers;
  }
  // No se usa X-Forwarded-For: su primera entrada la puede escribir el cliente.
  const ip = incoming.get('x-real-ip')?.trim();
  if (!ip) return headers;
  headers.set(EDGE_SECRET_HEADER, secret);
  // La API valida que sea una IP literal antes de usarla.
  headers.set(EDGE_CLIENT_IP_HEADER, ip);
  return headers;
}
