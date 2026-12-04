import { AsyncLocalStorage } from 'node:async_hooks';
import type { Role } from '@hiremind/shared';

/**
 * Contexto de empresa del request en curso. Lo crea un middleware por request y lo completa
 * el AuthGuard tras verificar el JWT y la membresía. Nunca se llena con datos del cliente sin verificar.
 */
export interface TenantStore {
  orgId?: string | undefined;
  userId?: string | undefined;
  role?: Role | undefined;
  /**
   * Solo para flujos de autenticación previos al contexto (login, refresh, invitaciones):
   * desactiva el filtro de la extensión. RLS sigue aplicando con las llaves de búsqueda exactas.
   */
  crossTenant?: boolean | undefined;
  /** Sesión del candidato (cookie hm_cs verificada): la única entrevista a la que tiene acceso. */
  candidate?: { interviewId: string; linkHashPrefix: string } | undefined;
  /**
   * Cuenta de candidato (cookie hm_ca verificada). Reino aparte: nunca convive con orgId/userId
   * y ningún guard de empresa la acepta.
   */
  candidateAccountId?: string | undefined;
}

export const tenantStorage = new AsyncLocalStorage<TenantStore>();

export function getTenantStore(): TenantStore | undefined {
  return tenantStorage.getStore();
}
