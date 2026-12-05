'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/**
 * Navegación que no es un enlace (p. ej. "Volver atrás"): se anuncia con este evento cancelable
 * antes de navegar. Si hay cambios sin guardar, el guard lo cancela y pide confirmar; al aceptar,
 * corre `go`.
 */
export const CANDIDATE_LEAVE_EVENT = 'hm:candidate-leave';
export interface CandidateLeaveDetail {
  readonly go: () => void;
}

/** Navega con `go` salvo que un guard de cambios sin guardar lo frene para confirmar. */
export function requestCandidateLeave(go: () => void): void {
  const event = new CustomEvent<CandidateLeaveDetail>(CANDIDATE_LEAVE_EVENT, {
    cancelable: true,
    detail: { go },
  });
  if (window.dispatchEvent(event)) go();
}

/** Destino interno de un clic en un enlace, o null si no hay que interceptarlo. */
export function interceptedHref(event: MouseEvent, current: Location): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target;
  const anchor = target instanceof Element ? target.closest('a[href]') : null;
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.target === '_blank' || anchor.hasAttribute('download')) return null;
  const url = new URL(anchor.href, current.href);
  // Otro origen: lo cubre beforeunload. Misma página (anclas #): no se pierde nada.
  if (url.origin !== current.origin || url.pathname === current.pathname) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Cambios sin guardar: mientras `dirty`, avisa al cerrar o recargar la pestaña (beforeunload) y
 * frena los enlaces internos (navegación del riel, menú de la cabecera, pie) y "Volver atrás"
 * (CANDIDATE_LEAVE_EVENT) para confirmar con un diálogo propio. `leave` sigue al destino pedido;
 * `stay` lo descarta.
 */
export function useUnsavedGuard(dirty: boolean) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  // Acción de "Volver atrás" frenada (se guarda en un objeto: un setState con una función la
  // ejecutaría como actualizador).
  const [pendingAction, setPendingAction] = useState<{ run: () => void } | null>(null);
  // La persona ya confirmó salir: si el destino es otro documento (p. ej. history.back tras una
  // recarga), beforeunload no debe pedir una segunda confirmación nativa.
  const leavingRef = useRef(false);

  useEffect(() => {
    if (!dirty) return;
    leavingRef.current = false;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leavingRef.current) return;
      event.preventDefault();
    };
    // Captura en document: corre antes que el onClick de next/link y lo detiene.
    const onClick = (event: MouseEvent) => {
      const href = interceptedHref(event, window.location);
      if (href === null) return;
      event.preventDefault();
      event.stopPropagation();
      setPending(href);
    };
    const onLeave = (event: Event) => {
      const detail = (event as CustomEvent<CandidateLeaveDetail | null>).detail;
      if (typeof detail?.go !== 'function') return;
      event.preventDefault();
      setPendingAction({ run: detail.go });
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener(CANDIDATE_LEAVE_EVENT, onLeave);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener(CANDIDATE_LEAVE_EVENT, onLeave);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  return {
    pending: pending ?? (pendingAction ? 'back' : null),
    stay: () => {
      setPending(null);
      setPendingAction(null);
    },
    leave: () => {
      const href = pending;
      const action = pendingAction;
      setPending(null);
      setPendingAction(null);
      leavingRef.current = true;
      if (href !== null) router.push(href);
      else action?.run();
    },
  };
}
