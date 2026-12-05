'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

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
 * frena los enlaces internos (navegación del riel, menú de la cabecera, pie) para confirmar con
 * un diálogo propio. `leave` sigue al destino pedido; `stay` lo descarta.
 */
export function useUnsavedGuard(dirty: boolean) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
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
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  return {
    pending,
    stay: () => {
      setPending(null);
    },
    leave: () => {
      const href = pending;
      setPending(null);
      if (href !== null) router.push(href);
    },
  };
}
