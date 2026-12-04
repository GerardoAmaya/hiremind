import { RUNNER_LOG_TAIL_MAX_CHARS } from '@hiremind/shared';

/**
 * Redacción de secretos en todo texto que sale del runner (logTail y mensajes de fallo).
 * Se aplica antes de recortar: un secreto partido por el recorte no debe sobrevivir.
 */

const REDACTED = '[REDACTED]';
/** Valores más cortos no se buscan literalmente: darían falsos positivos en logs normales. */
const MIN_SECRET_LENGTH = 6;

const PATTERNS: readonly [RegExp, string][] = [
  // Tokens de GitHub (instalación, OAuth, usuario, refresh) y PAT finos.
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, `gh*_${REDACTED}`],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, `github_pat_${REDACTED}`],
  // Llaves de AWS (lo demás que encuentre el escaneo de secretos de GRADE se borra literal).
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  // Credenciales en URLs (https://x-access-token:TOKEN@github.com/...).
  [/(\/\/[^/\s:@]+):[^@\s/]+@/g, `$1:${REDACTED}@`],
  // Cabeceras de autorización.
  [/\b(authorization:\s*)(basic|bearer|token)\s+[^\s"']+/gi, `$1$2 ${REDACTED}`],
  [/\b(bearer)\s+[A-Za-z0-9._~+/-]{16,}=*/gi, `$1 ${REDACTED}`],
  // URLs firmadas: se conserva la ruta, nunca la query (firma, credencial, expiración).
  [/(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>]*/g, `$1?${REDACTED}`],
  // Blobs cifrados de tests ocultos.
  [/\bhm1\.[A-Za-z0-9_-]{16,}/g, `hm1.${REDACTED}`],
  // Firmas HMAC del callback.
  [/\bv1=[0-9a-f]{64}\b/g, `v1=${REDACTED}`],
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type Redactor = (text: string) => string;

/** Crea un redactor que además borra los valores literales de los secretos dados (llaves del env). */
export function createRedactor(secrets: readonly (string | undefined)[]): Redactor {
  const literals = [
    ...new Set(secrets.filter((s): s is string => !!s && s.length >= MIN_SECRET_LENGTH)),
  ]
    // Primero los más largos: si uno contiene a otro, se borra entero.
    .sort((a, b) => b.length - a.length)
    .map((s) => new RegExp(escapeRegExp(s), 'g'));

  return (text: string): string => {
    let out = text;
    for (const re of literals) out = out.replace(re, REDACTED);
    for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
    return out;
  };
}

/** Cola del log: redacta y luego conserva los últimos `max` caracteres. */
export function buildLogTail(
  raw: string,
  redact: Redactor,
  max: number = RUNNER_LOG_TAIL_MAX_CHARS,
): string {
  const clean = redact(raw);
  return clean.length <= max ? clean : clean.slice(clean.length - max);
}

/** Recorta un texto a `max` caracteres (los mensajes de fallo van al reclutador, no completos). */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
