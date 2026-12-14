'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState, ViewTransition, type ReactNode } from 'react';
import type { SessionResponse } from '@hiremind/shared';
import {
  Button,
  cn,
  CommandPalette,
  Kbd,
  Notice,
  Skeleton,
  Tag,
  useCommandPaletteHotkey,
  type Command,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { NotFoundView } from '@/features/shell/not-found-view';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch, useThemeCommands } from '@/features/theme/theme-preference';
import { TourButton } from '@/features/tour/tour-button';
import { TourProvider, useTours } from '@/features/tour/tour-provider';
import { authApi } from '@/lib/api/auth';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { ADMIN_TOURS } from '@/lib/tour/tours';
import { AdminSessionContext } from './admin-session';

type ShellState =
  | { status: 'loading' }
  | { status: 'denied' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; session: SessionResponse };

/** Secciones del panel. `key` es la tecla del atajo G + tecla. */
export const ADMIN_NAV = [
  { id: 'overview', href: '/admin', key: 'P' },
  { id: 'orgs', href: '/admin/orgs', key: 'O' },
  { id: 'users', href: '/admin/users', key: 'U' },
  { id: 'audit', href: '/admin/audit', key: 'A' },
  { id: 'aiSpend', href: '/admin/ai-spend', key: 'S' },
] as const;

function isActive(pathname: string, href: string): boolean {
  return href === '/admin'
    ? pathname === '/admin'
    : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Carcasa de /admin. Vuelve a cargar la sesión en el cliente (el refresh rota cookies aquí) y
 * solo pinta el panel si `isPlatformAdmin`; cualquier otro caso (sin sesión, sin bandera) se ve
 * como un 404 corriente y no llama a ningún endpoint /admin.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations('admin');
  const tn = useTranslations('notFound');
  const apiErrorText = useApiErrorText();
  const [state, setState] = useState<ShellState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    authApi
      .me(controller.signal)
      .then((session) => {
        setState(
          session.user.isPlatformAdmin === true
            ? { status: 'ready', session }
            : { status: 'denied' },
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const code = isApiError(error) ? error.code : 'internal';
        // Sin sesión válida: mismo 404 que un no-admin.
        if (code === 'unauthorized' || code === 'forbidden' || code === 'not_found') {
          setState({ status: 'denied' });
          return;
        }
        setState({ status: 'error', code });
      });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  if (state.status === 'loading') {
    return (
      <div className="mx-auto max-w-5xl space-y-6 px-6 py-12" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-12 w-1/2" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (state.status === 'denied') {
    return (
      <NotFoundView
        copy={{ code: tn('code'), title: tn('title'), body: tn('body'), home: tn('home') }}
      />
    );
  }
  if (state.status === 'error') {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6">
        <Notice tone="fail">{apiErrorText(state.code)}</Notice>
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            setState({ status: 'loading' });
            setAttempt((n) => n + 1);
          }}
        >
          {t('retry')}
        </Button>
      </main>
    );
  }
  return (
    <TourProvider userId={state.session.user.id} tours={ADMIN_TOURS}>
      <AdminSessionContext value={state.session}>
        <AdminFrame session={state.session}>{children}</AdminFrame>
      </AdminSessionContext>
    </TourProvider>
  );
}

function AdminFrame({ session, children }: { session: SessionResponse; children: ReactNode }) {
  const t = useTranslations('admin');
  const tt = useTranslations('tours');
  const tTheme = useTranslations('common.theme');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const pathname = usePathname();
  const tours = useTours();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const hotkey = useMemo(() => (/Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K'), []);

  const togglePalette = useCallback(() => {
    setPaletteOpen((open) => !open);
  }, []);
  useCommandPaletteHotkey(togglePalette);
  useAdminShortcuts(router.push, !paletteOpen);
  const themeCommands = useThemeCommands();

  const commands = useMemo<Command[]>(() => {
    const go = t('nav.groupGo');
    const help = tt('ui.paletteGroup');
    const list: Command[] = ADMIN_NAV.map((item) => ({
      id: `admin-go-${item.id}`,
      label: t(`nav.items.${item.id}`),
      group: go,
      hint: item.href,
      keywords: [t(`nav.keywords.${item.id}`)],
      shortcut: ['G', item.key],
      onSelect: () => {
        router.push(item.href);
      },
    }));
    list.push({
      id: 'admin-create-org',
      label: t('nav.createOrg'),
      group: t('nav.groupActions'),
      hint: '/admin/orgs',
      keywords: [t('nav.keywords.createOrg')],
      onSelect: () => {
        router.push('/admin/orgs?new=1');
      },
    });
    list.push({
      id: 'admin-go-console',
      label: t('nav.console'),
      group: go,
      hint: '/app',
      keywords: [t('nav.keywords.console')],
      onSelect: () => {
        router.push('/app');
      },
    });
    const primary = tours.primary;
    if (primary) {
      list.push({
        id: 'tour-current',
        label: tt('ui.paletteCurrent'),
        group: help,
        hint: tt(`${primary.id}.name`),
        keywords: [tt('ui.keywords')],
        onSelect: () => {
          // La paleta se cierra primero: el recorrido no arranca encima de un diálogo.
          setTimeout(() => {
            tours.start(primary.id);
          }, 0);
        },
      });
    }
    list.push({
      id: 'tour-reset',
      label: tt('ui.paletteReset'),
      group: help,
      keywords: [tt('ui.keywords')],
      onSelect: () => {
        tours.reset();
        setResetDone(true);
      },
    });
    list.push(...themeCommands);
    return list;
  }, [t, tt, router, tours, themeCommands]);

  const navLinks = ADMIN_NAV.map((item, index) => {
    const active = isActive(pathname, item.href);
    return (
      <li key={item.id} className="shrink-0">
        <Link
          href={item.href}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'group relative flex items-center gap-3 px-5 py-2.5 text-sm transition-colors duration-150',
            active ? 'text-foreground' : 'text-text-2 hover:text-foreground',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'absolute inset-y-1.5 left-0 w-0.5 bg-amber transition-opacity duration-150',
              active ? 'opacity-100' : 'opacity-0 group-hover:opacity-40',
            )}
          />
          <span aria-hidden className="font-mono text-[0.6875rem] text-text-3">
            {String(index + 1).padStart(2, '0')}
          </span>
          <span className="flex-1">{t(`nav.items.${item.id}`)}</span>
          <span aria-hidden className="hidden gap-1 lg:group-hover:flex">
            <Kbd>G</Kbd>
            <Kbd>{item.key}</Kbd>
          </span>
        </Link>
      </li>
    );
  });

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <a
        href="#admin-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {t('nav.skipToContent')}
      </a>
      <aside className="flex flex-col border-b border-border bg-panel lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
        <div className="space-y-1 border-b border-border px-5 py-5">
          <p className="label-mono text-amber-text">{t('brand')}</p>
          <p className="font-condensed text-xl font-medium">{t('title')}</p>
          <Tag tone="amber">{t('badge')}</Tag>
        </div>
        <div className="space-y-2 px-3 py-4">
          {/* Salida clara del panel: toda sesión pertenece a una empresa (no hay admin sin
              membresía), así que /app siempre abre; una empresa suspendida muestra su aviso. */}
          <Link
            href="/app"
            data-testid="admin-back"
            className="flex w-full items-center gap-2 border border-border px-3 py-2 font-mono text-xs text-amber-text transition-colors hover:border-amber/70 hover:bg-panel-raised"
          >
            <span aria-hidden>←</span>
            <span className="flex-1">{t('nav.back')}</span>
          </Link>
          <button
            type="button"
            data-tour="palette"
            onClick={togglePalette}
            aria-haspopup="dialog"
            className="flex w-full items-center gap-2 border border-border bg-inset px-3 py-2 text-left font-mono text-xs text-text-2 transition-colors hover:border-amber/70"
          >
            <span aria-hidden className="text-amber-text">
              &gt;
            </span>
            <span className="flex-1">{t('nav.paletteButton')}</span>
            <Kbd aria-hidden>{hotkey}</Kbd>
          </button>
        </div>
        <nav aria-label={t('nav.label')} data-tour="nav" className="flex-1">
          <ul className="flex overflow-x-auto lg:block">{navLinks}</ul>
        </nav>
        <div className="hidden space-y-3 border-t border-border px-5 py-4 lg:block">
          <div className="min-w-0">
            <p className="truncate text-sm">{session.user.name}</p>
            <p className="truncate font-mono text-xs text-text-3">{session.user.email}</p>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span aria-hidden className="label-mono text-text-3">
              {tTheme('legend')}
            </span>
            <ThemePreferenceSwitch />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span aria-hidden className="label-mono text-text-3">
              {tCommon('language')}
            </span>
            <LocaleSwitch />
          </div>
        </div>
      </aside>

      <main id="admin-main" tabIndex={-1} className="min-w-0 px-4 py-8 sm:px-8 lg:px-10 lg:py-10">
        <div className="mx-auto max-w-6xl">
          <div className="mb-4 flex min-h-8 items-center justify-end gap-3">
            {resetDone ? (
              <p role="status" className="font-mono text-xs text-text-3">
                {tt('ui.resetDone')}
              </p>
            ) : null}
            <TourButton />
            <ThemePreferenceSwitch className="lg:hidden" />
            <LocaleSwitch className="lg:hidden" />
          </div>
          <ViewTransition key={pathname} enter="hm-page-in" exit="hm-page-out" default="none">
            <div>{children}</div>
          </ViewTransition>
        </div>
      </main>

      <CommandPalette
        commands={commands}
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        label={t('nav.paletteLabel')}
        placeholder={t('nav.palettePlaceholder')}
        emptyText={t('nav.paletteEmpty')}
      />
    </div>
  );
}

/** Atajos G + tecla del panel; se ignoran mientras se escribe en un campo o con modificadores. */
function useAdminShortcuts(push: (href: string) => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let armedUntil = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }
      const key = event.key.toUpperCase();
      if (key === 'G') {
        armedUntil = Date.now() + 1200;
        return;
      }
      if (Date.now() > armedUntil) return;
      armedUntil = 0;
      const item = ADMIN_NAV.find((n) => n.key === key);
      if (item) {
        event.preventDefault();
        push(item.href);
      } else if (key === 'C') {
        event.preventDefault();
        push('/app');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [push, enabled]);
}
