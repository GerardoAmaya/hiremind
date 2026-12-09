'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, cn, Skeleton } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { notificationHref } from './notification-text';
import { useNotifications } from './notifications-provider';
import { useNotificationText } from './use-notification-text';

/**
 * Campana de notificaciones de la barra superior: insignia con el total sin leer y un panel con
 * las últimas. El botón expone aria-expanded; Escape cierra y devuelve el foco al botón; un clic
 * fuera también cierra. Sin la API de notificaciones (404 de una versión anterior) no se muestra.
 */
export function NotificationsBell({
  align = 'right',
  className,
}: {
  readonly align?: 'left' | 'right';
  readonly className?: string;
}) {
  const t = useTranslations('notifications');
  const state = useNotifications();
  const text = useNotificationText();
  const date = useDateFormat();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const setPanelOpen = state?.setPanelOpen;
  const refresh = state?.refresh;

  useEffect(() => {
    setPanelOpen?.(open);
    if (!open) return;
    refresh?.();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, setPanelOpen, refresh]);

  if (!state || state.status === 'unavailable') return null;
  const { items, unreadCount, status } = state;
  const now = new Date();

  return (
    <div ref={root} className={cn('relative', className)} data-testid="notifications-bell">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((current) => !current);
        }}
        className="relative flex size-8 items-center justify-center border border-border text-text-2 transition-colors hover:border-amber hover:text-amber-text"
      >
        <span className="sr-only">
          {unreadCount > 0 ? t('openWithCount', { count: unreadCount }) : t('open')}
        </span>
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="square"
          className="size-4"
        >
          <path d="M3.5 11.5V7a4.5 4.5 0 019 0v4.5M2.5 11.5h11M6.5 13.5h3" />
        </svg>
        {unreadCount > 0 ? (
          <span
            aria-hidden
            className="absolute -right-1.5 -top-1.5 min-w-4 border border-amber bg-background px-0.5 text-center font-mono text-[0.625rem] leading-4 tabular-nums text-amber-text"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <section
          id={panelId}
          aria-label={t('title')}
          className={cn(
            'absolute top-full z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] border border-border bg-panel-raised shadow-hm-pop',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <h2 className="label-mono text-text-2">{t('title')}</h2>
            <button
              type="button"
              disabled={unreadCount === 0}
              onClick={state.markAllRead}
              className="label-mono text-amber-text hover:underline disabled:pointer-events-none disabled:text-text-3"
            >
              {t('markAll')}
            </button>
          </header>
          <div className="max-h-96 overflow-y-auto">
            {status === 'loading' ? (
              <div role="status" className="space-y-2 p-3">
                <span className="sr-only">{t('loading')}</span>
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </div>
            ) : status === 'error' ? (
              <div role="alert" className="space-y-2 p-4 text-sm text-text-2">
                <p>{t('error')}</p>
                <button
                  type="button"
                  onClick={state.refresh}
                  className="label-mono border border-border px-2 py-1 text-foreground hover:border-amber"
                >
                  {t('retry')}
                </button>
              </div>
            ) : items.length === 0 ? (
              <p className="p-4 text-sm text-text-2">{t('empty')}</p>
            ) : (
              <ul>
                {items.map((n) => (
                  <li key={n.id} className="border-b border-border last:border-b-0">
                    <Link
                      href={notificationHref(n)}
                      onClick={() => {
                        state.markRead(n.id);
                        setOpen(false);
                      }}
                      className={cn(
                        'flex gap-3 px-3 py-2.5 transition-colors hover:bg-panel focus-visible:bg-panel',
                        n.readAt === null && 'bg-amber/5',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'mt-1.5 size-1.5 shrink-0',
                          n.readAt === null ? 'bg-amber' : 'bg-transparent',
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="label-mono block text-text-3">
                          {text.label(n)}
                          {n.readAt === null ? (
                            <span className="sr-only"> · {t('unread')}</span>
                          ) : null}
                        </span>
                        <span className="block text-sm">{text.title(n)}</span>
                        <span className="block font-mono text-xs text-text-3">
                          {date.relative(n.createdAt, now)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
                {state.hasMore ? (
                  <li className="border-t border-border p-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full"
                      loading={state.loadingMore}
                      onClick={state.loadMore}
                    >
                      {t('loadMore')}
                    </Button>
                  </li>
                ) : null}
              </ul>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
