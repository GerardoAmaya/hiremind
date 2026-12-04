'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GradeEvent, GradeStatus, GradeView } from '@hiremind/shared';
import { EXPIRED_LOGIN } from '@/features/shell/use-resource';
import { gradingApi } from '@/lib/api/grading';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { GRADE_POLL_MS, isLiveGrade, mergeEvents } from '@/lib/grading/grading';

export type GradeState =
  | { readonly status: 'loading' }
  | { readonly status: 'missing' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | { readonly status: 'ready'; readonly grade: GradeView };

export interface GradeProgressState {
  readonly events: readonly GradeEvent[];
  readonly logTail: string;
  readonly cursor: number;
  /** Último estado que reportó el sondeo (PENDING -> RUNNING sin pedir la vista completa). */
  readonly status: GradeStatus | null;
}

const EMPTY_PROGRESS: GradeProgressState = { events: [], logTail: '', cursor: 0, status: null };

export type RetryState = 'idle' | 'busy' | ApiErrorCode;

/**
 * Calificación del reto con su terminal en vivo:
 * - GET .../grade al montar (404 = todavía no hay calificación).
 * - Mientras esté PENDING o RUNNING, sondea GET .../grade/events?after=<cursor> cada ~2 s (con la
 *   pestaña oculta espera a que vuelva). Cuando el sondeo informa READY o FAILED, pide la vista
 *   completa una vez y se detiene.
 * - `retry` llama a POST .../grade/retry (202 con la vista nueva) y reinicia la terminal.
 */
export function useGrade(orgId: string, interviewId: string) {
  const router = useRouter();
  const [state, setState] = useState<GradeState>({ status: 'loading' });
  const [progress, setProgress] = useState<GradeProgressState>(EMPTY_PROGRESS);
  const [retryState, setRetryState] = useState<RetryState>('idle');
  const [nonce, setNonce] = useState(0);

  // El router en una ref: los efectos de carga y sondeo no se reinician si cambia su identidad.
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  const onAuthError = useCallback((error: unknown) => {
    if (isApiError(error) && error.code === 'unauthorized') {
      routerRef.current.replace(EXPIRED_LOGIN(window.location.pathname));
      return true;
    }
    return false;
  }, []);

  // Vista completa.
  useEffect(() => {
    const controller = new AbortController();
    gradingApi
      .get(orgId, interviewId, controller.signal)
      .then((grade) => {
        setProgress(EMPTY_PROGRESS);
        setState({ status: 'ready', grade });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || onAuthError(error)) return;
        if (isApiError(error) && error.code === 'not_found') {
          setState({ status: 'missing' });
          return;
        }
        setState({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
      });
    return () => {
      controller.abort();
    };
  }, [orgId, interviewId, nonce, onAuthError]);

  // Sondeo de la terminal: una clave por intento en curso.
  const liveKey =
    state.status === 'ready' && isLiveGrade(state.grade.status)
      ? `${state.grade.id}:${state.grade.attempt}`
      : null;

  useEffect(() => {
    if (liveKey === null) return;
    const controller = new AbortController();
    let timer = 0;
    let cursor = 0;

    const finish = async () => {
      try {
        const grade = await gradingApi.get(orgId, interviewId, controller.signal);
        if (!controller.signal.aborted) setState({ status: 'ready', grade });
      } catch (error) {
        if (controller.signal.aborted || onAuthError(error)) return;
        // Si falla, se reintenta en el próximo ciclo.
        timer = window.setTimeout(tick, GRADE_POLL_MS);
      }
    };

    const poll = async () => {
      try {
        const next = await gradingApi.events(orgId, interviewId, cursor, controller.signal);
        if (controller.signal.aborted) return;
        cursor = Math.max(cursor, next.cursor);
        setProgress((prev) => ({
          events: mergeEvents(prev.events, next.events),
          logTail: next.logTail,
          cursor,
          status: next.status,
        }));
        if (!isLiveGrade(next.status)) {
          await finish();
          return;
        }
      } catch (error) {
        if (controller.signal.aborted || onAuthError(error)) return;
        // Un fallo de red durante el sondeo no borra lo que ya se ve: se reintenta.
      }
      if (!controller.signal.aborted) timer = window.setTimeout(tick, GRADE_POLL_MS);
    };

    const tick = () => {
      if (document.hidden) {
        const onVisible = () => {
          if (!document.hidden) {
            document.removeEventListener('visibilitychange', onVisible);
            void poll();
          }
        };
        document.addEventListener('visibilitychange', onVisible);
        controller.signal.addEventListener('abort', () => {
          document.removeEventListener('visibilitychange', onVisible);
        });
        return;
      }
      void poll();
    };

    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [liveKey, orgId, interviewId, onAuthError]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    setNonce((n) => n + 1);
  }, []);

  const retry = useCallback(async () => {
    setRetryState('busy');
    try {
      const grade = await gradingApi.retry(orgId, interviewId);
      setProgress(EMPTY_PROGRESS);
      setState({ status: 'ready', grade });
      setRetryState('idle');
      return true;
    } catch (error) {
      if (onAuthError(error)) return false;
      setRetryState(isApiError(error) ? error.code : 'internal');
      return false;
    }
  }, [orgId, interviewId, onAuthError]);

  return { state, progress, retryState, reload, retry };
}
