/**
 * Origen público del sitio para metadatos absolutos (OpenGraph, sitemap, robots). Orden:
 * SITE_URL (servidor, opcional), el dominio de producción que expone Vercel y, en local,
 * http://localhost:3000. Solo se acepta un origen http(s) válido.
 */
export function siteUrl(env: Record<string, string | undefined> = process.env): URL {
  const candidates = [
    env.SITE_URL,
    env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
  ];
  for (const value of candidates) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' || url.protocol === 'http:') return new URL(url.origin);
    } catch {
      // Valor inválido: se prueba el siguiente.
    }
  }
  return new URL('http://localhost:3000');
}

/** Rutas privadas o con tokens: fuera de buscadores. */
export const NON_INDEXABLE_PATHS = [
  '/app',
  '/admin',
  '/i',
  '/invite',
  '/api',
  '/register',
  '/r',
  // Links de un solo uso del correo de aplicación (la página de empleos sí se indexa).
  '/careers/confirm',
  '/careers/delete',
];
