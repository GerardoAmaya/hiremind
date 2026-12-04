export interface SentryDsn {
  readonly publicKey: string;
  /** Origen del ingest (https://oNNN.ingest.sentry.io): lo único que se abre en connect-src. */
  readonly origin: string;
  readonly projectId: string;
  /** Endpoint de sobres con la clave pública en la query (sin cabeceras: evita preflight CORS). */
  readonly envelopeUrl: string;
}

/**
 * Valida un DSN de Sentry (`https://<clave>@<host>/<proyecto>`). Cualquier otra forma devuelve
 * null y el reporte queda apagado: nunca se abre la CSP a un origen mal escrito.
 */
export function parseSentryDsn(raw: string | undefined | null): SentryDsn | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !url.username || url.password) return null;
  if (!/^[a-f0-9]{16,64}$/i.test(url.username)) return null;
  const projectId = url.pathname.replace(/^\/+|\/+$/g, '');
  if (!/^\d{1,20}$/.test(projectId)) return null;
  if (url.search || url.hash) return null;
  const origin = url.origin;
  const query = new URLSearchParams({ sentry_key: url.username, sentry_version: '7' });
  return {
    publicKey: url.username,
    origin,
    projectId,
    envelopeUrl: `${origin}/api/${projectId}/envelope/?${query.toString()}`,
  };
}
