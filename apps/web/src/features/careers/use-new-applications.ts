'use client';

import { useEffect, useState } from 'react';
import { careersApi } from '@/lib/api/careers';

/** Evento de ventana: la bandeja cambió (revisar, invitar, descartar) y el contador debe releerse. */
export const APPLICATIONS_CHANGED_EVENT = 'hm:applications-changed';

export function notifyApplicationsChanged(): void {
  window.dispatchEvent(new Event(APPLICATIONS_CHANGED_EVENT));
}

/**
 * Conteo de aplicaciones nuevas (confirmadas y sin revisar) para la insignia del menú. Se relee al
 * cambiar de ruta y cuando la bandeja avisa; un fallo deja la insignia oculta (no es crítica).
 */
export function useNewApplications(orgId: string, pathname: string): number {
  const [count, setCount] = useState(0);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => {
      setVersion((n) => n + 1);
    };
    window.addEventListener(APPLICATIONS_CHANGED_EVENT, bump);
    return () => {
      window.removeEventListener(APPLICATIONS_CHANGED_EVENT, bump);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    careersApi
      .summary(orgId, controller.signal)
      .then((summary) => {
        setCount(summary.newCount);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCount(0);
      });
    return () => {
      controller.abort();
    };
  }, [orgId, pathname, version]);

  return count;
}
