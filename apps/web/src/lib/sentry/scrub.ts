/**
 * Limpieza de datos antes de mandar un error a Sentry: nada de tokens, correos ni queries.
 * - URL: sin query ni hash; los segmentos con token (`/i/<token>`, `/invite/<token>`) y cualquier
 *   segmento largo tipo token o UUID se reemplazan por marcadores.
 * - Texto (mensajes y pilas): correos, Bearer, JWT, tokens largos y queries de URLs embebidas.
 */
const TOKEN_ROUTES = new Set(['i', 'invite']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKENISH = /^[A-Za-z0-9_-]{24,}$/;

export function scrubUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw, 'http://scrub.invalid');
  } catch {
    return '[invalid-url]';
  }
  const segments = url.pathname.split('/');
  const clean = segments.map((segment, index) => {
    if (!segment) return segment;
    const previous = segments[index - 1] ?? '';
    if (TOKEN_ROUTES.has(previous) && segment !== 'behavioral' && TOKENISH.test(segment)) {
      return '[token]';
    }
    if (UUID.test(segment)) return '[id]';
    if (TOKENISH.test(segment)) return '[redacted]';
    return segment;
  });
  const path = clean.join('/');
  return url.origin === 'http://scrub.invalid' ? path : `${url.origin}${path}`;
}

export function scrubText(text: string): string {
  return (
    text
      // URLs embebidas: se limpian igual que la de la página.
      .replace(/https?:\/\/[^\s"'<>)]+/g, (match) => scrubUrl(match))
      .replace(/\/(i|invite)\/[A-Za-z0-9_-]{24,}/g, '/$1/[token]')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
      .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[jwt]')
      .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '[redacted]')
  );
}
