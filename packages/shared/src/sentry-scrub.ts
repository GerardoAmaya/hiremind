/**
 * F8 · Limpieza de eventos de Sentry (api y voice) antes de salir del proceso (`beforeSend` y
 * `beforeBreadcrumb`). Sentry se inicia con `sendDefaultPii: false`; esto es la segunda capa:
 * nunca salen cookies, cabeceras de autenticación, cuerpos de petición, tokens en la URL, correos,
 * secretos con formato conocido (JWT, llaves de Anthropic, Google, GitHub, Groq) ni datos del
 * usuario más allá de su id. Pura y sin dependencias de Sentry (tipado estructural).
 */

const REDACTED = '[redacted]';
const MAX_DEPTH = 8;

/** Cabeceras que se conservan (todo lo demás se borra: lista blanca). */
const SAFE_HEADERS = new Set([
  'accept',
  'accept-language',
  'content-length',
  'content-type',
  'host',
  'origin',
  'referer',
  'user-agent',
  'x-cloud-trace-context',
  'x-request-id',
]);

/** Nombres de campos cuyo valor nunca sale, en cualquier nivel del evento. */
const SENSITIVE_KEY =
  /pass(word)?|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|signature|ticket|credential|^email$|^ip(_address)?$/i;

/** Parámetros de query que se redactan (magic links, OAuth, tickets, firmas). */
const SENSITIVE_PARAM =
  /^(token|code|state|ticket|key|secret|signature|sig|password|access_token|refresh_token|id_token|installation_id|setup_action)$/i;

const PATTERNS: readonly [RegExp, string][] = [
  // JWT (tres segmentos base64url empezando por un encabezado JSON).
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, '[jwt]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]'],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, '[anthropic-key]'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, '[google-key]'],
  [/\bgsk_[A-Za-z0-9]{20,}/g, '[groq-key]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[github-token]'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[private-key]'],
  // Credenciales en URLs de conexión (postgres://user:pass@host, redis://:pass@host).
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s:/@]*:[^\s@/]+@/gi, '$1[redacted]@'],
  // Magic link del candidato y de invitaciones: /i/<token>, /invite/<token>.
  [/\/(i|invite|invitations)\/[A-Za-z0-9_-]{16,}/g, '/$1/[token]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
];

/** Reemplaza secretos y correos dentro de un texto libre. */
export function scrubText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return scrubQuery(out);
}

/** Redacta los valores de parámetros sensibles de cualquier query string dentro del texto. */
function scrubQuery(text: string): string {
  return text.replace(/([?&;])([^=&#\s]+)=([^&#\s]*)/g, (match, sep: string, key: string) =>
    SENSITIVE_PARAM.test(decodeSafe(key)) ? `${sep}${key}=${REDACTED}` : match,
  );
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function scrubValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (depth >= MAX_DEPTH || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY.test(key) ? REDACTED : scrubValue(inner, depth + 1);
  }
  return out;
}

/** Forma mínima de lo que se toca de un evento de Sentry. */
interface ScrubbableRequest {
  url?: string;
  query_string?: unknown;
  headers?: Record<string, string>;
  cookies?: unknown;
  data?: unknown;
  env?: unknown;
  [key: string]: unknown;
}

export interface ScrubbableEvent {
  request?: ScrubbableRequest;
  user?: { id?: string | number; [key: string]: unknown };
  breadcrumbs?: unknown[];
  [key: string]: unknown;
}

function scrubRequest(request: ScrubbableRequest): ScrubbableRequest {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    if (SAFE_HEADERS.has(name.toLowerCase())) headers[name] = scrubText(value);
  }
  const out: ScrubbableRequest = { headers };
  if (typeof request.method === 'string') out.method = request.method;
  if (typeof request.url === 'string') out.url = scrubText(request.url);
  if (typeof request.query_string === 'string' && request.query_string.length > 0) {
    out.query_string = scrubQuery(`?${request.query_string}`).slice(1);
  }
  // Nunca: cookies, cuerpo (CV, respuestas, transcripciones) ni variables de entorno.
  return out;
}

/**
 * Devuelve una copia limpia del evento (no muta el original). `null` nunca: el evento sale, pero
 * sin datos sensibles.
 */
export function scrubEvent<E extends object>(event: E): E {
  // Tipado estructural: sirve para el ErrorEvent de @sentry/node sin depender del paquete.
  const { request, user, ...rest } = event as ScrubbableEvent;
  const out = scrubValue(rest, 0) as ScrubbableEvent;
  if (request !== undefined) out.request = scrubRequest(request);
  // Solo el id opaco del usuario (uuid), nunca correo, nombre ni IP.
  if (user !== undefined) {
    out.user = user.id === undefined ? {} : { id: String(user.id) };
  }
  return out as E;
}

/** Breadcrumbs (consola, http): misma limpieza. */
export function scrubBreadcrumb<B extends object>(breadcrumb: B): B {
  return scrubValue(breadcrumb, 0) as B;
}
