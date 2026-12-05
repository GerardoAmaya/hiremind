'use client';

import { useEffect, useSyncExternalStore } from 'react';
import type { CandidateSession } from '@hiremind/shared';
import { candidateAccountApi } from '@/lib/api/candidate-account';

/**
 * Sesión del candidato compartida por la cabecera y el panel de aplicación: una sola consulta a
 * /candidate-auth/me por carga de página (el cliente rota el refresh si el access venció). Solo se
 * consulta si el servidor vio la pista hm_cah: una visita anónima no hace ninguna petición.
 */
export type CandidateSessionState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'signed-in'; readonly session: CandidateSession }
  | { readonly status: 'signed-out'; readonly reason?: 'deleted' };

const IDLE: CandidateSessionState = { status: 'idle' };
let state: CandidateSessionState = IDLE;
const listeners = new Set<() => void>();

function emit(next: CandidateSessionState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function loadCandidateSession(): void {
  if (state.status !== 'idle') return;
  emit({ status: 'loading' });
  candidateAccountApi
    .me()
    .then((session) => {
      emit({ status: 'signed-in', session });
    })
    .catch(() => {
      // 401 tras el intento de refresh = sin sesión; un fallo de red también se trata como
      // "sin sesión" (la persona puede aplicar como invitada o volver a entrar).
      emit({ status: 'signed-out' });
    });
}

/** Tras entrar (link mágico) o al refrescar el perfil: la cabecera se actualiza sin recargar. */
export function setCandidateSession(session: CandidateSession | null, reason?: 'deleted'): void {
  if (session) emit({ status: 'signed-in', session });
  else emit(reason ? { status: 'signed-out', reason } : { status: 'signed-out' });
}

/** Solo para tests. */
export function resetCandidateSession(): void {
  state = IDLE;
}

/**
 * Estado de la sesión. Con `hint` en false no consulta nada (anónimo). En el servidor y durante
 * la hidratación devuelve "loading" si hay pista, así la UI reserva el sitio sin parpadear.
 */
export function useCandidateSession(hint: boolean): CandidateSessionState {
  const current = useSyncExternalStore(
    subscribe,
    () => state,
    () => IDLE,
  );
  useEffect(() => {
    if (hint) loadCandidateSession();
  }, [hint]);
  if (current.status === 'idle') return hint ? { status: 'loading' } : { status: 'signed-out' };
  return current;
}
