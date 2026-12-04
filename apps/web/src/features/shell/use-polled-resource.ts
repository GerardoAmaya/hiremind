'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { EXPIRED_LOGIN } from './use-resource';

export type PolledState<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'missing' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | { readonly status: 'ready'; readonly data: T; readonly refreshing: boolean };

/**
 * Recurso del reclutador con sondeo (detalle de una ronda, banco de la defensa...):
 * - 404 = todavía no existe ('missing'); 401 = sesión vencida, al login.
 * - Tras cada respuesta, `nextDelay(data, intento)` dice en cuántos ms volver a pedir (null = parar).
 * - Con la pestaña oculta no se consulta (se retoma al volver). Un fallo durante el sondeo no borra
 *   lo que ya se ve.
 * - `reload()` vuelve a pedir ya y reinicia el retroceso; `replace(data)` pone una respuesta que
 *   ya se tiene (p. ej. la de un POST) y retoma el sondeo desde ahí.
 */
export function usePolledResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  nextDelay: (data: T, attempt: number) => number | null,
  deps: readonly unknown[],
) {
  const router = useRouter();
  const [state, setState] = useState<PolledState<T>>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);
  const attemptRef = useRef(0);
  const pendingRef = useRef<T | null>(null);
  const fetcherRef = useRef(fetcher);
  const delayRef = useRef(nextDelay);
  useEffect(() => {
    fetcherRef.current = fetcher;
    delayRef.current = nextDelay;
  });
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;

    const schedule = (data: T) => {
      const delay = delayRef.current(data, attemptRef.current);
      if (delay === null) return;
      attemptRef.current += 1;
      timer = window.setTimeout(tick, delay);
    };

    const fetchOnce = async () => {
      try {
        const data = await fetcherRef.current(controller.signal);
        if (controller.signal.aborted) return;
        setState({ status: 'ready', data, refreshing: false });
        schedule(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isApiError(error) && error.code === 'unauthorized') {
          routerRef.current.replace(EXPIRED_LOGIN(window.location.pathname));
          return;
        }
        if (isApiError(error) && error.code === 'not_found') {
          setState({ status: 'missing' });
          return;
        }
        setState((prev) =>
          prev.status === 'ready'
            ? { ...prev, refreshing: false }
            : { status: 'error', code: isApiError(error) ? error.code : 'internal' },
        );
      }
    };

    const tick = () => {
      if (document.hidden) {
        const onVisible = () => {
          if (!document.hidden) {
            document.removeEventListener('visibilitychange', onVisible);
            void fetchOnce();
          }
        };
        document.addEventListener('visibilitychange', onVisible);
        controller.signal.addEventListener('abort', () => {
          document.removeEventListener('visibilitychange', onVisible);
        });
        return;
      }
      setState((prev) => (prev.status === 'ready' ? { ...prev, refreshing: true } : prev));
      void fetchOnce();
    };

    // Con datos ya puestos por replace() se arranca por el sondeo; si no, se pide ya.
    if (pendingRef.current !== null) {
      const data = pendingRef.current;
      pendingRef.current = null;
      schedule(data);
    } else {
      void fetchOnce();
    }
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
    // `deps` identifica el recurso (organización, entrevista).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, ...deps]);

  const reload = useCallback(() => {
    attemptRef.current = 0;
    setState((prev) =>
      prev.status === 'ready' ? { ...prev, refreshing: true } : { status: 'loading' },
    );
    setNonce((n) => n + 1);
  }, []);

  const replace = useCallback((data: T) => {
    attemptRef.current = 0;
    pendingRef.current = data;
    setState({ status: 'ready', data, refreshing: false });
    setNonce((n) => n + 1);
  }, []);

  return { state, reload, replace };
}
