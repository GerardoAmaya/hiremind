// Solo servidor (usa next/headers).
import { cookies } from 'next/headers';
import { CANDIDATE_ACCOUNT_COOKIES } from '@hiremind/shared';

/**
 * ¿Hay pista de sesión de candidato? (cookie hm_cah sin secreto, o el access aún vivo). Solo decide
 * si el cliente consulta /me; la autorización real la hace la API con hm_ca.
 */
export async function hasCandidateSessionHint(): Promise<boolean> {
  const jar = await cookies();
  return jar.has(CANDIDATE_ACCOUNT_COOKIES.hint) || jar.has(CANDIDATE_ACCOUNT_COOKIES.access);
}
