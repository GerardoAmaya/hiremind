'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BehavioralRoundDetail } from '@hiremind/shared';
import { EXPIRED_LOGIN } from '@/features/shell/use-resource';
import { behavioralApi } from '@/lib/api/behavioral';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { nextPollDelay, shouldPoll } from '@/lib/behavioral/detail';

export type DetailState =
  | { readonly status: 'loading' }
  | { readonly status: 'missing' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | {
      readonly status: 'ready';
      readonly detail: BehavioralRoundDetail;
      readonly refreshing: boolean;
    };

/**
 * Detalle de la ronda conductual con sondeo: mientras la ronda está en curso, cerrada sin evaluar o
 * evaluando, se vuelve a pedir con retroceso (3 s -> 30 s); se detiene en EVALUATED o FAILED.
 * Con la pestaña oculta no se consulta (se retoma al volver).
 */
export function useBehavioralDetail(orgId: string, interviewId: string) {
  const router = useRouter();
  const [state, setState] = useState<DetailState>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);
  const attemptRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;

    const fetchOnce = async () => {
      try {
        const detail = await behavioralApi.detail(orgId, interviewId, controller.signal);
        if (controller.signal.aborted) return;
        setState({ status: 'ready', detail, refreshing: false });
        if (shouldPoll(detail.status)) {
          const delay = nextPollDelay(attemptRef.current, detail.status);
          attemptRef.current += 1;
          timer = window.setTimeout(tick, delay);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isApiError(error) && error.code === 'unauthorized') {
          router.replace(EXPIRED_LOGIN(window.location.pathname));
          return;
        }
        if (isApiError(error) && error.code === 'not_found') {
          setState({ status: 'missing' });
          return;
        }
        setState((prev) =>
          // Un fallo durante el sondeo no borra lo que ya se ve.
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

    void fetchOnce();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [orgId, interviewId, nonce, router]);

  /** Vuelve a pedir ya y reinicia el retroceso (p. ej. tras "Reevaluar"). */
  const reload = useCallback(() => {
    attemptRef.current = 0;
    setState((prev) =>
      prev.status === 'ready' ? { ...prev, refreshing: true } : { status: 'loading' },
    );
    setNonce((n) => n + 1);
  }, []);

  return { state, reload };
}
