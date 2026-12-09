'use client';

import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Notification } from '@hiremind/shared';
import { useToasts } from '@hiremind/ui';
import { isApiError } from '@/lib/api/errors';
import { notificationsApi } from '@/lib/api/notifications';
import { notificationTone } from './notification-text';
import { useNotificationText } from './use-notification-text';

/** Sondeo cada 25 s (decisión del dueño: sin SSE ni WebSocket); con la pestaña oculta no consulta. */
export const NOTIFICATIONS_POLL_MS = 25_000;
/** Máximo de avisos emergentes por sondeo; el resto se resume en uno. */
const MAX_TOASTS_PER_POLL = 2;

export interface NotificationsState {
  readonly status: 'loading' | 'ready' | 'error' | 'unavailable';
  readonly items: readonly Notification[];
  readonly unreadCount: number;
  /** El panel avisa si está abierto: con el panel abierto no hay avisos emergentes. */
  readonly setPanelOpen: (open: boolean) => void;
  readonly refresh: () => void;
  readonly markRead: (id: string) => void;
  readonly markAllRead: () => void;
  /** Hay notificaciones más antiguas que las que se ven. */
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly loadMore: () => void;
}

const NotificationsContext = createContext<NotificationsState | null>(null);

export function useNotifications(): NotificationsState | null {
  return useContext(NotificationsContext);
}

export function NotificationsProvider({
  orgId,
  children,
}: {
  readonly orgId: string;
  readonly children: ReactNode;
}) {
  const toasts = useToasts();
  const t = useTranslations('notifications');
  const text = useNotificationText();
  const [state, setState] = useState<{
    status: NotificationsState['status'];
    items: readonly Notification[];
    unreadCount: number;
    /** Cursor de la primera página (null = no hay más antiguas). */
    cursor: string | null;
  }>({ status: 'loading', items: [], unreadCount: 0, cursor: null });
  // Páginas anteriores pedidas con "Ver anteriores": el sondeo solo refresca la primera página.
  const [older, setOlder] = useState<{
    items: readonly Notification[];
    cursor: string | null | undefined;
    loading: boolean;
  }>({ items: [], cursor: undefined, loading: false });
  const panelOpen = useRef(false);
  const known = useRef<Set<string> | null>(null);
  // Los textos y el sistema de avisos cambian de identidad con el idioma: se leen por ref para no
  // reiniciar el sondeo.
  const announce = useRef<(fresh: Notification[]) => void>(() => undefined);
  useEffect(() => {
    announce.current = (fresh) => {
      for (const n of fresh.slice(0, MAX_TOASTS_PER_POLL)) {
        toasts.push({ tone: notificationTone(n.type), title: text.title(n) });
      }
      const extra = fresh.length - MAX_TOASTS_PER_POLL;
      if (extra > 0) toasts.push({ tone: 'info', title: t('moreToasts', { count: extra }) });
    };
  });

  const fetchOnce = useCallback(
    async (signal: AbortSignal): Promise<boolean> => {
      try {
        const page = await notificationsApi.list(orgId, signal);
        const seen = known.current;
        const fresh = page.items.filter((n) => n.readAt === null && !(seen?.has(n.id) ?? true));
        known.current = new Set([...(seen ?? []), ...page.items.map((n) => n.id)]);
        // La primera carga no avisa (solo deja la insignia); con el panel abierto tampoco.
        if (seen !== null && fresh.length > 0 && !panelOpen.current) announce.current(fresh);
        setState({
          status: 'ready',
          items: page.items,
          unreadCount: page.unreadCount,
          cursor: page.nextCursor ?? null,
        });
        return true;
      } catch (error) {
        if (signal.aborted) return false;
        // Una API anterior sin el endpoint: se apaga la campana en silencio (sin aviso ni reintento).
        if (isApiError(error) && error.status === 404) {
          setState({ status: 'unavailable', items: [], unreadCount: 0, cursor: null });
          return false;
        }
        // Un fallo de red no borra lo que ya se ve; se reintenta en el siguiente sondeo.
        setState((current) =>
          current.status === 'ready' ? current : { ...current, status: 'error' },
        );
        return true;
      }
    },
    [orgId],
  );

  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    known.current = null;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        const keepPolling = await fetchOnce(controller.signal);
        // 404 = endpoint inexistente (API anterior): no se vuelve a preguntar.
        if (!keepPolling) return;
      }
      if (stopped) return;
      timer = setTimeout(() => void tick(), NOTIFICATIONS_POLL_MS);
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || stopped) return;
      // Al volver a la pestaña se pide ya en vez de esperar al próximo ciclo.
      clearTimeout(timer);
      void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchOnce, nonce]);

  const markRead = useCallback(
    (id: string) => {
      setState((current) => ({
        ...current,
        items: current.items.map((n) =>
          n.id === id && n.readAt === null ? { ...n, readAt: new Date().toISOString() } : n,
        ),
        unreadCount: current.items.some((n) => n.id === id && n.readAt === null)
          ? Math.max(0, current.unreadCount - 1)
          : current.unreadCount,
      }));
      setOlder((current) => ({
        ...current,
        items: current.items.map((n) =>
          n.id === id && n.readAt === null ? { ...n, readAt: new Date().toISOString() } : n,
        ),
      }));
      notificationsApi
        .read(orgId, id)
        .then((result) => {
          setState((current) => ({ ...current, unreadCount: result.unreadCount }));
        })
        .catch(() => {
          // La lectura es un detalle: el próximo sondeo corrige el estado real.
        });
    },
    [orgId],
  );

  const markAllRead = useCallback(() => {
    setState((current) => ({
      ...current,
      items: current.items.map((n) =>
        n.readAt === null ? { ...n, readAt: new Date().toISOString() } : n,
      ),
      unreadCount: 0,
    }));
    setOlder((current) => ({
      ...current,
      items: current.items.map((n) =>
        n.readAt === null ? { ...n, readAt: new Date().toISOString() } : n,
      ),
    }));
    notificationsApi.readAll(orgId).catch(() => {
      refresh();
    });
  }, [orgId, refresh]);

  // Cursor vigente: el de la última página anterior cargada o, si no hay, el de la primera.
  const nextCursor = older.cursor === undefined ? state.cursor : older.cursor;
  const loadMore = useCallback(() => {
    if (nextCursor === null || older.loading) return;
    const cursor = nextCursor;
    setOlder((current) => ({ ...current, loading: true }));
    notificationsApi
      .list(orgId, undefined, cursor)
      .then((page) => {
        setOlder((current) => ({
          items: [...current.items, ...page.items],
          cursor: page.nextCursor ?? null,
          loading: false,
        }));
      })
      .catch(() => {
        setOlder((current) => ({ ...current, loading: false }));
      });
  }, [orgId, nextCursor, older.loading]);

  const setPanelOpen = useCallback((open: boolean) => {
    panelOpen.current = open;
  }, []);

  const value = useMemo<NotificationsState>(() => {
    // La primera página manda (se refresca sola); las anteriores se agregan sin repetir.
    const ids = new Set(state.items.map((n) => n.id));
    const items = [...state.items, ...older.items.filter((n) => !ids.has(n.id))];
    return {
      ...state,
      items,
      setPanelOpen,
      refresh,
      markRead,
      markAllRead,
      hasMore: state.status === 'ready' && nextCursor !== null,
      loadingMore: older.loading,
      loadMore,
    };
  }, [state, older, nextCursor, loadMore, setPanelOpen, refresh, markRead, markAllRead]);

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}
