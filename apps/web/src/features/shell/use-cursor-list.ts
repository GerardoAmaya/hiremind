'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Page } from '@hiremind/shared';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { EXPIRED_LOGIN, type Resource } from './use-resource';

interface ListState<T> {
  readonly key: string;
  readonly status: 'loading' | 'ready' | 'error';
  readonly code: ApiErrorCode;
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly loadingMore: boolean;
  readonly moreError: ApiErrorCode | null;
}

/** Tope de páginas al refrescar en silencio (nunca un bucle sin fin). */
const REFRESH_MAX_PAGES = 20;

const initial = <T>(key: string): ListState<T> => ({
  key,
  status: 'loading',
  code: 'internal',
  items: [],
  nextCursor: null,
  loadingMore: false,
  moreError: null,
});

/**
 * Lista paginada por cursor ("Cargar más"). `key` incluye la empresa y los filtros: si cambia, se
 * vuelve a la primera página (el cursor nunca se mezcla con otros filtros). Tras cargar más, el
 * foco pasa a la primera fila nueva (`[data-row-key]`, tabIndex -1) sin mover el scroll; si falla,
 * el foco sigue en el botón (que no se deshabilita al cargar, ver LoadMore) y pasa a "Reintentar".
 * Un 401 vuelve al login.
 */
export function useCursorList<T extends { id: string }>(
  key: string,
  loadPage: (cursor: string | undefined, signal: AbortSignal) => Promise<Page<T>>,
  options: {
    /**
     * 'login' (por defecto): un 401 lleva al login de empresas. 'error': se muestra como error
     * (el área del candidato tiene su propio acceso).
     */
    unauthorized?: 'login' | 'error';
  } = {},
) {
  const unauthorized = options.unauthorized ?? 'login';
  const router = useRouter();
  const [state, setState] = useState<ListState<T>>(() => initial<T>(key));
  const [attempt, setAttempt] = useState(0);
  // Fila a enfocar cuando se pinte la página nueva (ref: no provoca otro render).
  const focusId = useRef<string | null>(null);
  const moreController = useRef<AbortController | null>(null);
  // Refresco silencioso en curso: ref propia, así "Cargar más" no la pisa y un cambio de filtro
  // la puede cancelar.
  const refreshController = useRef<AbortController | null>(null);
  const loadRef = useRef(loadPage);
  const itemsRef = useRef<readonly T[]>([]);

  const current: ListState<T> = state.key === key ? state : initial<T>(key);

  // `loadPage` se recrea en cada render; la última versión queda a mano para las peticiones.
  useEffect(() => {
    loadRef.current = loadPage;
    itemsRef.current = current.items;
  });

  const fail = useCallback(
    (error: unknown): ApiErrorCode | null => {
      if (unauthorized === 'login' && isApiError(error) && error.code === 'unauthorized') {
        router.replace(EXPIRED_LOGIN(window.location.pathname));
        return null;
      }
      return isApiError(error) ? error.code : 'internal';
    },
    [router, unauthorized],
  );

  useEffect(() => {
    const controller = new AbortController();
    moreController.current?.abort();
    refreshController.current?.abort();
    loadRef
      .current(undefined, controller.signal)
      .then((page) => {
        setState({
          ...initial<T>(key),
          status: 'ready',
          items: page.items,
          nextCursor: page.nextCursor,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const code = fail(error);
        if (code !== null) setState({ ...initial<T>(key), status: 'error', code });
      });
    return () => {
      controller.abort();
      moreController.current?.abort();
      refreshController.current?.abort();
    };
  }, [key, attempt, fail]);

  // Foco en la primera fila nueva una vez pintada (sin desplazar la página).
  useEffect(() => {
    const id = focusId.current;
    if (id === null) return;
    const row = document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(id)}"]`);
    if (row === null) return;
    focusId.current = null;
    row.focus({ preventScroll: true });
  }, [current.items]);

  const loadMore = useCallback(() => {
    if (current.status !== 'ready' || current.loadingMore || current.nextCursor === null) return;
    const cursor = current.nextCursor;
    const controller = new AbortController();
    moreController.current = controller;
    setState((s) => (s.key === key ? { ...s, loadingMore: true, moreError: null } : s));
    loadRef
      .current(cursor, controller.signal)
      .then((page) => {
        // Sin duplicados si una fila se movió entre páginas (p. ej. tras una mutación local).
        const seen = new Set(itemsRef.current.map((i) => i.id));
        const fresh = page.items.filter((i) => !seen.has(i.id));
        setState((s) =>
          s.key === key
            ? {
                ...s,
                items: [...s.items, ...fresh.filter((i) => !s.items.some((o) => o.id === i.id))],
                nextCursor: page.nextCursor,
                loadingMore: false,
              }
            : s,
        );
        focusId.current = fresh[0]?.id ?? null;
      })
      .catch((error: unknown) => {
        // Cancelada (p. ej. por un refresco): se apaga el "cargando" para no dejar el botón atascado.
        if (controller.signal.aborted) {
          setState((s) => (s.key === key ? { ...s, loadingMore: false } : s));
          return;
        }
        const code = fail(error);
        setState((s) => (s.key === key ? { ...s, loadingMore: false, moreError: code } : s));
      });
  }, [current.status, current.loadingMore, current.nextCursor, key, fail]);

  const reload = useCallback(() => {
    setState((s) => ({ ...initial<T>(s.key) }));
    setAttempt((n) => n + 1);
  }, []);

  /**
   * Vuelve a pedir en silencio las filas ya cargadas (desde la primera página hasta cubrir las que
   * había, con tope) sin pasar por "cargando": las filas siguen montadas y conservan su estado
   * local. Un fallo deja la lista como estaba.
   */
  const refresh = useCallback(() => {
    const want = itemsRef.current.length;
    const controller = new AbortController();
    moreController.current?.abort();
    refreshController.current?.abort();
    refreshController.current = controller;
    void (async () => {
      const items: T[] = [];
      let cursor: string | undefined;
      let next: string | null = null;
      for (let i = 0; i < REFRESH_MAX_PAGES; i++) {
        const page = await loadRef.current(cursor, controller.signal);
        items.push(...page.items.filter((item) => !items.some((o) => o.id === item.id)));
        next = page.nextCursor;
        if (next === null || items.length >= want) break;
        cursor = next;
      }
      if (controller.signal.aborted) return;
      setState((s) =>
        s.key === key ? { ...s, items, nextCursor: next, loadingMore: false, moreError: null } : s,
      );
    })().catch((error: unknown) => {
      if (!controller.signal.aborted) fail(error);
    });
  }, [key, fail]);

  /** Reemplaza una fila tras una mutación (misma posición) sin volver a pedir la lista. */
  const update = useCallback(
    (item: T) => {
      setState((s) =>
        s.key === key ? { ...s, items: s.items.map((i) => (i.id === item.id ? item : i)) } : s,
      );
    },
    [key],
  );

  /** Quita una fila (p. ej. tras borrarla) sin volver a pedir la lista. */
  const remove = useCallback(
    (id: string) => {
      setState((s) => (s.key === key ? { ...s, items: s.items.filter((i) => i.id !== id) } : s));
    },
    [key],
  );

  const resource: Resource<readonly T[]> =
    current.status === 'loading'
      ? { status: 'loading' }
      : current.status === 'error'
        ? { status: 'error', code: current.code }
        : { status: 'ready', data: current.items };

  return {
    /** Para LoadState: carga y error de la PRIMERA página. */
    resource,
    items: current.items,
    hasMore: current.nextCursor !== null,
    loadingMore: current.loadingMore,
    moreError: current.moreError,
    loadMore,
    reload,
    refresh,
    update,
    remove,
  };
}
