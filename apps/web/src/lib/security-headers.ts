/**
 * Cabeceras de seguridad comunes de la web (las arma next.config.ts). La CSP con nonce va aparte,
 * por petición, en src/proxy.ts.
 *
 * Anti-framing: X-Frame-Options DENY en TODAS las rutas salvo la página insertable de vacantes
 * (/careers/<slug>/embed), que otros sitios pueden enmarcar. Esa excepción también existe en la
 * CSP (frame-ancestors) y en nada más.
 */
export interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

/** Todo menos /careers/<slug>/embed (con o sin barra final). Sintaxis path-to-regexp de Next. */
export const ANTI_FRAMING_SOURCE = '/:path((?!careers/[^/]+/embed/?$).*)';

export const COMMON_SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  // El micrófono solo para nuestro propio origen; cámara y geolocalización bloqueadas.
  { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=()' },
];

export const ANTI_FRAMING_HEADERS = [{ key: 'X-Frame-Options', value: 'DENY' }];

/** Reglas base (van antes de las específicas: con la misma clave, la última gana). */
export function securityHeaderRules(): HeaderRule[] {
  return [
    { source: '/(.*)', headers: COMMON_SECURITY_HEADERS },
    { source: ANTI_FRAMING_SOURCE, headers: ANTI_FRAMING_HEADERS },
  ];
}
