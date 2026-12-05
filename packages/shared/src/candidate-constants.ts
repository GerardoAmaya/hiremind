/**
 * Constantes de las cuentas de candidato SIN zod: las usa la cabecera de /careers en el navegador
 * (cookie de pista y destino tras entrar) y no deben arrastrar zod a ese bundle.
 */

export const CANDIDATE_ACCOUNT_COOKIES = {
  access: 'hm_ca',
  refresh: 'hm_cr',
  oauth: 'hm_coa',
  /**
   * Pista sin secreto (valor "1", legible por la web): "probablemente hay sesión". Evita que cada
   * visita anónima a /careers pida /me y un refresh; no autoriza nada (eso lo hace hm_ca).
   */
  hint: 'hm_cah',
} as const;

export const CANDIDATE_RETURN_TO_DEFAULT = '/candidate/profile';
// Lista blanca de caracteres de una ruta relativa: sin esquema (':'), barras invertidas ni controles.
const RETURN_TO_CHARS = /^[A-Za-z0-9\-._~/?#&=%+]*$/;

/**
 * Destino tras entrar: solo rutas propias del área de candidato o de la página de empleos.
 * Cualquier otra cosa (incluido /app) se descarta y se usa el destino por defecto.
 */
export function sanitizeCandidateReturnTo(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return null;
  if (!RETURN_TO_CHARS.test(value)) return null;
  if (!/^\/(?:careers|candidate)(?:[/?#]|$)/.test(value)) return null;
  if (value.includes('//') || value.includes('..')) return null;
  return value;
}
