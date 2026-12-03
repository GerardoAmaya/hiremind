'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';

export type Resource<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | { readonly status: 'ready'; readonly data: T };

export const EXPIRED_LOGIN = (next: string) =>
  `/login?${new URLSearchParams({ next, reason: 'expired' }).toString()}`;

/**
 * Carga datos de la API con cancelación al desmontar. Un 401 tras el intento de refresh del cliente
 * significa sesión perdida: vuelve al login conservando la ruta.
 * `key` identifica la petición: si cambia, se vuelve a cargar.
 */
export function useResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>) {
  const router = useRouter();
  const [state, setState] = useState<{ key: string; value: Resource<T> }>({
    key,
    value: { status: 'loading' },
  });
  const [attempt, setAttempt] = useState(0);

  // Si cambia la clave, se muestra "cargando" sin esperar al efecto (sin render con datos viejos).
  const current: Resource<T> = state.key === key ? state.value : { status: 'loading' };

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => {
        setState({ key, value: { status: 'ready', data } });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isApiError(error) && error.code === 'unauthorized') {
          router.replace(EXPIRED_LOGIN(window.location.pathname));
          return;
        }
        setState({
          key,
          value: { status: 'error', code: isApiError(error) ? error.code : 'internal' },
        });
      });
    return () => {
      controller.abort();
    };
    // `load` se recrea en cada render; la clave y el intento deciden cuándo recargar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, router]);

  const reload = useCallback(() => {
    setState((s) => ({ key: s.key, value: { status: 'loading' } }));
    setAttempt((n) => n + 1);
  }, []);

  /** Reemplaza los datos tras una mutación sin volver a pedirlos. */
  const replace = useCallback(
    (data: T) => {
      setState({ key, value: { status: 'ready', data } });
    },
    [key],
  );

  return { state: current, reload, replace };
}
