import { RUNNER_LOG_TAIL_MAX_CHARS } from '@hiremind/shared';

/**
 * Segunda redacción de la cola del log del runner antes de mostrarla al reclutador (el runner ya
 * redacta; esto es defensa en profundidad). Borra los valores literales de los secretos del env y
 * los patrones conocidos de credenciales.
 */

const REDACTED = '[REDACTED]';
const MIN_SECRET_LENGTH = 6;

const PATTERNS: readonly [RegExp, string][] = [
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, `gh*_${REDACTED}`],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, `github_pat_${REDACTED}`],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, `sk-ant-${REDACTED}`],
  [/\bsk-[A-Za-z0-9]{20,}/g, `sk-${REDACTED}`],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, `AIza${REDACTED}`],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, `$1${REDACTED}`],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, `xox-${REDACTED}`],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, `jwt.${REDACTED}`],
  [/(\/\/[^/\s:@]+):[^@\s/]+@/g, `$1:${REDACTED}@`],
  [/\b(authorization:\s*)(basic|bearer|token)\s+[^\s"']+/gi, `$1$2 ${REDACTED}`],
  [/\b(bearer)\s+[A-Za-z0-9._~+/-]{16,}=*/gi, `$1 ${REDACTED}`],
  [/(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>]*/g, `$1?${REDACTED}`],
  [/\bhm1\.[A-Za-z0-9_-]{16,}/g, `hm1.${REDACTED}`],
  [/\bv1=[0-9a-f]{64}\b/g, `v1=${REDACTED}`],
  [
    /\b((?:password|passwd|secret|token|api[_-]?key|access[_-]?key)\s*[=:]\s*)["']?[^\s"']{4,}/gi,
    `$1${REDACTED}`,
  ],
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type Redactor = (text: string) => string;

export function createRedactor(secrets: readonly (string | undefined)[]): Redactor {
  const literals = [
    ...new Set(secrets.filter((s): s is string => !!s && s.length >= MIN_SECRET_LENGTH)),
  ]
    .sort((a, b) => b.length - a.length)
    .map((s) => new RegExp(escapeRegExp(s), 'g'));
  return (text: string): string => {
    let out = text;
    for (const re of literals) out = out.replace(re, REDACTED);
    for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
    return out.length <= RUNNER_LOG_TAIL_MAX_CHARS
      ? out
      : out.slice(out.length - RUNNER_LOG_TAIL_MAX_CHARS);
  };
}
