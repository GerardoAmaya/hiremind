'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, ViewTransition, type ReactNode } from 'react';
import type { Interview, SessionResponse } from '@hiremind/shared';
import {
  Button,
  cn,
  CommandPalette,
  Kbd,
  MonoLabel,
  Notice,
  Skeleton,
  Tag,
  ToastProvider,
  useCommandPaletteHotkey,
  useToasts,
  type Command,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { DemoBanner } from '@/features/demo/demo-banner';
import { DemoProvider, useDemo } from '@/features/demo/demo-context';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch, useThemeCommands } from '@/features/theme/theme-preference';
import { NotificationsBell } from '@/features/notifications/notifications-bell';
import { NotificationsProvider } from '@/features/notifications/notifications-provider';
import { TourButton } from '@/features/tour/tour-button';
import { TourProvider, useTours } from '@/features/tour/tour-provider';
import { tourCommands } from '@/features/tour/tour-commands';
import { useNewApplications } from '@/features/careers/use-new-applications';
import { authApi } from '@/lib/api/auth';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, ORG_SUSPENDED_EVENT, type ApiErrorCode } from '@/lib/api/errors';
import { jobIdFromPath } from '@/lib/report/compare';
import { APP_TOURS, demoTour } from '@/lib/tour/tours';
import { SessionProvider } from './session-context';
import { SuspendedOrg } from './suspended-org';
import { EXPIRED_LOGIN } from './use-resource';

type SessionState =
  | { status: 'loading' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; session: SessionResponse };

/** Secciones de la consola. `key` es la tecla del atajo G + tecla. */
const ALL_NAV = [
  { id: 'dashboard', href: '/app', key: 'D' },
  { id: 'jobs', href: '/app/jobs', key: 'J' },
  { id: 'candidates', href: '/app/candidates', key: 'C' },
  { id: 'applications', href: '/app/applications', key: 'A' },
  { id: 'interviews', href: '/app/interviews', key: 'I' },
  { id: 'integrations', href: '/app/settings/github', key: 'S' },
  { id: 'aiSpend', href: '/app/settings/ai-spend', key: 'U' },
] as const;

function isActive(pathname: string, href: string): boolean {
  return href === '/app'
    ? pathname === '/app'
    : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Carcasa de /app. La sesión se carga en el cliente (GET /api/v1/auth/me): si el access token
 * caducó, el cliente de API refresca y la API rota las cookies en el navegador. Los hijos solo se
 * montan con la sesión lista, así que todo lo de /app se pinta tras la hidratación.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Una ruta de empresa respondió 403 org_suspended a mitad de sesión (ver lib/api/errors.ts).
  const [suspendedLive, setSuspendedLive] = useState(false);

  useEffect(() => {
    const onSuspended = () => {
      setSuspendedLive(true);
    };
    window.addEventListener(ORG_SUSPENDED_EVENT, onSuspended);
    return () => {
      window.removeEventListener(ORG_SUSPENDED_EVENT, onSuspended);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    authApi
      .me(controller.signal)
      .then((session) => {
        setState({ status: 'ready', session });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isApiError(error) && error.code === 'unauthorized') {
          router.replace(EXPIRED_LOGIN(window.location.pathname));
          return;
        }
        setState({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
      });
    return () => {
      controller.abort();
    };
  }, [router, attempt]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  if (state.status === 'loading') return <ShellSkeleton label={t('loading')} />;

  if (state.status === 'error') {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6">
        <Notice tone="fail">
          <p>{t('loadError')}</p>
          <p className="text-text-2">{apiErrorText(state.code)}</p>
        </Notice>
        <Button variant="outline" onClick={retry} className="self-start">
          {t('retry')}
        </Button>
      </main>
    );
  }

  const { session } = state;
  if (session.organization.status === 'SUSPENDED' || suspendedLive) {
    return <SuspendedFrame session={session} />;
  }

  const demoExpiresAt = session.organization.demo?.expiresAt ?? null;
  return (
    <SessionProvider value={session}>
      <DemoProvider expiresAt={demoExpiresAt}>
        <SessionTours userId={session.user.id}>
          <ShellToasts>
            <NotificationsProvider orgId={session.organization.id}>
              <Frame session={session}>{children}</Frame>
            </NotificationsProvider>
          </ShellToasts>
        </SessionTours>
      </DemoProvider>
    </SessionProvider>
  );
}

/** Sistema global de avisos (toasts) de la consola: apilables, con barra de tiempo y acción. */
function ShellToasts({ children }: { children: ReactNode }) {
  const tt = useTranslations('tours');
  return <ToastProvider dismissLabel={tt('ui.dismiss')}>{children}</ToastProvider>;
}

/**
 * Recorridos de la consola. En una empresa demo suma el recorrido del demo (que gana al del
 * panel) y espera a tener la entrevista de ejemplo antes de arrancar ninguno solo.
 */
function SessionTours({ userId, children }: { userId: string; children: ReactNode }) {
  const demo = useDemo();
  const sampleId = demo?.info?.sampleInterviewId ?? null;
  const tours = useMemo(
    () => (sampleId ? [demoTour(sampleId), ...APP_TOURS] : APP_TOURS),
    [sampleId],
  );
  return (
    <TourProvider userId={userId} tours={tours} autoStart={!demo || sampleId !== null}>
      {children}
    </TourProvider>
  );
}

function SuspendedFrame({ session }: { session: SessionResponse }) {
  const { logout, loggingOut } = useLogout();
  return (
    <SuspendedOrg
      organizationName={session.organization.name}
      onLogout={() => void logout()}
      loggingOut={loggingOut}
    />
  );
}

/** Cierra la sesión y vuelve al login; si ya no existía, el resultado es el mismo. */
function useLogout() {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<ApiErrorCode | null>(null);
  const logout = useCallback(async () => {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await authApi.logout();
      router.replace('/login');
    } catch (error) {
      // Si la sesión ya no existe, el resultado es el mismo: fuera.
      if (isApiError(error) && error.code === 'unauthorized') {
        router.replace('/login');
        return;
      }
      setLogoutError(isApiError(error) ? error.code : 'internal');
      setLoggingOut(false);
    }
  }, [router]);
  return { logout, loggingOut, logoutError };
}

function Frame({ session, children }: { session: SessionResponse; children: ReactNode }) {
  const t = useTranslations('nav');
  const tt = useTranslations('tours');
  const tr = useTranslations('roles');
  const tTheme = useTranslations('common.theme');
  const tCommon = useTranslations('common');
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Frame solo se monta en el cliente (tras cargar la sesión): navigator existe.
  const hotkey = useMemo(() => (/Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K'), []);
  const { logout, loggingOut, logoutError } = useLogout();
  const tours = useTours();
  const { push: pushToast } = useToasts();

  const togglePalette = useCallback(() => {
    setPaletteOpen((open) => !open);
  }, []);
  useCommandPaletteHotkey(togglePalette);
  useGoShortcuts(router.push, !paletteOpen);
  const interviews = usePaletteInterviews(session.organization.id, paletteOpen);
  const newApplications = useNewApplications(session.organization.id, pathname);
  const themeCommands = useThemeCommands();

  const currentJobId = jobIdFromPath(pathname);
  // El gasto de IA es solo del OWNER (la API se lo niega al resto).
  const isOwner = session.role === 'OWNER';
  const nav = useMemo(() => ALL_NAV.filter((item) => item.id !== 'aiSpend' || isOwner), [isOwner]);

  const commands = useMemo<Command[]>(() => {
    const go = t('groupGo');
    const act = t('groupActions');
    return [
      ...nav.map((item) => ({
        id: `go-${item.id}`,
        label: t(`items.${item.id}`),
        group: go,
        hint: item.href,
        keywords: [t(`keywords.${item.id}`)],
        shortcut: ['G', item.key],
        onSelect: () => {
          router.push(item.href);
        },
      })),
      {
        id: 'new-job',
        label: t('actions.newJob'),
        group: act,
        hint: '/app/jobs/new',
        keywords: [t('keywords.newJob')],
        onSelect: () => {
          router.push('/app/jobs/new');
        },
      },
      {
        id: 'upload-candidate',
        label: t('actions.uploadCandidate'),
        group: act,
        hint: '/app/candidates/new',
        keywords: [t('keywords.uploadCandidate')],
        onSelect: () => {
          router.push('/app/candidates/new');
        },
      },
      {
        id: 'view-applications',
        label: t('actions.viewApplications'),
        group: act,
        hint: '/app/applications',
        keywords: [t('keywords.viewApplications')],
        onSelect: () => {
          router.push('/app/applications?status=NEW');
        },
      },
      {
        id: 'careers-metrics',
        label: t('actions.careersMetrics'),
        group: act,
        hint: '/app/applications/metrics',
        keywords: [t('keywords.careersMetrics')],
        onSelect: () => {
          router.push('/app/applications/metrics');
        },
      },
      {
        id: 'invite-interview',
        label: t('actions.inviteInterview'),
        group: act,
        hint: '/app/interviews/new',
        keywords: [t('keywords.inviteInterview')],
        onSelect: () => {
          router.push('/app/interviews/new');
        },
      },
      // En una vacante: comparar sus candidatos lado a lado.
      ...(currentJobId === null
        ? []
        : [
            {
              id: 'compare-candidates',
              label: t('actions.compareCandidates'),
              group: act,
              hint: `/app/jobs/${currentJobId}/compare`,
              keywords: [t('keywords.compareCandidates')],
              onSelect: () => {
                router.push(`/app/jobs/${currentJobId}/compare`);
              },
            },
          ]),
      {
        id: 'archived-candidates',
        label: t('actions.archivedCandidates'),
        group: act,
        hint: '/app/candidates?archived=1',
        keywords: [t('keywords.archivedCandidates')],
        onSelect: () => {
          router.push('/app/candidates?archived=1');
        },
      },
      {
        id: 'discarded-interviews',
        label: t('actions.discardedInterviews'),
        group: act,
        hint: '/app/interviews?decision=REJECTED',
        keywords: [t('keywords.discardedInterviews')],
        onSelect: () => {
          router.push('/app/interviews?decision=REJECTED');
        },
      },
      ...interviews.map((interview) => ({
        id: `interview-${interview.id}`,
        label: t('interviewCommand', { name: interview.candidateName }),
        group: t('groupInterviews'),
        hint: interview.jobTitle,
        keywords: [interview.jobTitle, t('keywords.interviewDetail')],
        onSelect: () => {
          router.push(`/app/interviews/${interview.id}`);
        },
      })),
      ...(session.user.isPlatformAdmin
        ? [
            {
              id: 'go-admin',
              label: t('items.admin'),
              group: go,
              hint: '/admin',
              keywords: [t('keywords.admin')],
              onSelect: () => {
                router.push('/admin');
              },
            },
          ]
        : []),
      ...themeCommands,
      ...tourCommands(tt, tours, (title) => {
        pushToast({ tone: 'pass', title });
      }),
      {
        id: 'logout',
        label: t('actions.logout'),
        group: act,
        keywords: ['logout', 'salir'],
        onSelect: () => {
          void logout();
        },
      },
    ];
  }, [
    t,
    pushToast,
    tt,
    router,
    logout,
    interviews,
    session.user.isPlatformAdmin,
    nav,
    tours,
    themeCommands,
    currentJobId,
  ]);

  const navLinks = (variant: 'rail' | 'bar') =>
    nav.map((item, index) => {
      const active = isActive(pathname, item.href);
      return (
        <li key={item.id} className={variant === 'bar' ? 'shrink-0' : undefined}>
          <Link
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'group relative flex items-center gap-3 text-sm transition-colors duration-150',
              variant === 'rail' ? 'px-5 py-2.5' : 'px-3 py-3',
              active ? 'text-foreground' : 'text-text-2 hover:text-foreground',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'absolute bg-amber transition-opacity duration-150',
                variant === 'rail' ? 'inset-y-1.5 left-0 w-0.5' : 'inset-x-2 bottom-0 h-0.5',
                active ? 'opacity-100' : 'opacity-0 group-hover:opacity-40',
              )}
            />
            <span aria-hidden className="font-mono text-[0.6875rem] text-text-3">
              {String(index + 1).padStart(2, '0')}
            </span>
            <span className="flex-1">{t(`items.${item.id}`)}</span>
            {item.id === 'applications' && newApplications > 0 ? (
              <span className="min-w-5 border border-candidate/60 bg-candidate/10 px-1 text-center font-mono text-[0.6875rem] tabular-nums text-candidate">
                {newApplications > 99 ? '99+' : newApplications}
                <span className="sr-only">
                  {' '}
                  {t('newApplicationsBadge', { count: newApplications })}
                </span>
              </span>
            ) : null}
            {variant === 'rail' ? (
              <span aria-hidden className="hidden gap-1 group-hover:flex">
                <Kbd>G</Kbd>
                <Kbd>{item.key}</Kbd>
              </span>
            ) : null}
          </Link>
        </li>
      );
    });

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] print:block">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {t('skipToContent')}
      </a>

      {/* Riel lateral (escritorio) */}
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-border bg-panel lg:flex print:hidden!">
        <div className="flex items-start justify-between gap-2 border-b border-border px-5 py-5">
          <div className="min-w-0 space-y-1">
            <Link href="/app" className="label-mono text-amber-text hover:text-foreground">
              HireMind
            </Link>
            <p className="truncate font-condensed text-xl font-medium">
              {session.organization.name}
            </p>
          </div>
          <NotificationsBell align="left" className="shrink-0" />
        </div>
        <div className="px-3 py-4">
          <button
            type="button"
            onClick={togglePalette}
            aria-haspopup="dialog"
            data-tour="palette"
            className="flex w-full items-center gap-2 border border-border bg-inset px-3 py-2 text-left font-mono text-xs text-text-2 transition-colors hover:border-amber/70"
          >
            <span aria-hidden className="text-amber-text">
              &gt;
            </span>
            <span className="flex-1">{t('paletteButton')}</span>
            <Kbd aria-hidden>{hotkey}</Kbd>
          </button>
        </div>
        <nav aria-label={t('label')} data-tour="nav" className="flex-1">
          <ul>{navLinks('rail')}</ul>
          {session.user.isPlatformAdmin ? (
            <Link
              href="/admin"
              className="label-mono mx-5 mt-4 flex items-center gap-2 border-t border-border pt-4 text-text-3 hover:text-amber-text"
            >
              <span aria-hidden>&gt;_</span>
              {t('items.admin')}
            </Link>
          ) : null}
        </nav>
        <div className="space-y-3 border-t border-border px-5 py-4">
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
          <div className="flex items-center justify-between gap-2">
            <Tag tone={session.role === 'OWNER' ? 'amber' : 'candidate'}>{tr(session.role)}</Tag>
            <Button variant="ghost" size="sm" onClick={() => void logout()} loading={loggingOut}>
              {loggingOut ? t('loggingOut') : t('logout')}
            </Button>
          </div>
        </div>
      </aside>

      {/* Barra superior (móvil y tableta) */}
      <header className="sticky top-0 z-20 border-b border-border bg-background lg:hidden print:hidden!">
        <div className="flex h-12 items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <MonoLabel className="text-amber-text">HM</MonoLabel>
            <span className="truncate font-condensed text-lg">{session.organization.name}</span>
          </div>
          <div className="flex items-center gap-2">
            <NotificationsBell />
            <ThemePreferenceSwitch className="hidden sm:block" />
            <LocaleSwitch className="hidden sm:block" />
            <Button variant="outline" size="sm" onClick={togglePalette} aria-haspopup="dialog">
              {/* El nombre accesible incluye el texto visible (WCAG 2.5.3): "Buscar o ejecutar… Ctrl K". */}
              <span className="sr-only">{t('paletteButton')} </span>
              {hotkey}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void logout()} loading={loggingOut}>
              {t('logout')}
            </Button>
          </div>
        </div>
        <nav
          aria-label={t('label')}
          data-tour="nav"
          className="relative overflow-x-auto border-t border-border [scrollbar-width:none]"
        >
          <ul className="flex">{navLinks('bar')}</ul>
        </nav>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="min-w-0 px-4 py-8 sm:px-8 lg:px-10 lg:py-10 print:p-0"
      >
        {/* Al imprimir (PDF del informe) solo sale el contenido: sin banners ni navegación. */}
        <div className="mx-auto max-w-6xl print:hidden">
          <DemoBanner organizationId={session.organization.id} />
          {logoutError ? (
            <Notice tone="fail" className="mb-6">
              {apiErrorText(logoutError)}
            </Notice>
          ) : null}
          {tours.primary ? (
            <div className="-mt-4 mb-2 flex justify-end">
              <TourButton />
            </div>
          ) : null}
        </div>
        {/* Transición entre rutas (Link y router.push son transiciones de React); la query no cuenta. */}
        <ViewTransition key={pathname} enter="hm-page-in" exit="hm-page-out" default="none">
          <div className="mx-auto max-w-6xl">{children}</div>
        </ViewTransition>
      </main>

      <CommandPalette
        commands={commands}
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        label={t('paletteLabel')}
        placeholder={t('palettePlaceholder')}
        emptyText={t('paletteEmpty')}
        footer={
          <>
            <span className="flex items-center gap-1.5">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> {t('paletteMove')}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>↵</Kbd> {t('paletteRun')}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>Esc</Kbd> {t('paletteClose')}
            </span>
          </>
        }
      />
    </div>
  );
}

/**
 * Entrevistas para la paleta (abrir el detalle). Se piden la primera vez que se abre la paleta y
 * se refrescan en cada apertura; un fallo deja la paleta con sus comandos fijos.
 */
function usePaletteInterviews(orgId: string, open: boolean): Interview[] {
  const [items, setItems] = useState<Interview[]>([]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    hiringApi
      .listInterviews(orgId, controller.signal, { limit: 30 })
      .then((page) => {
        setItems(page.items);
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [orgId, open]);
  return items;
}

/**
 * Atajos G + tecla (estilo Gmail/GitHub): G D panel, G J vacantes, G C candidatos, G I entrevistas,
 * G S integraciones.
 * Se ignoran mientras se escribe en un campo o con modificadores.
 */
function useGoShortcuts(push: (href: string) => void, enabled: boolean) {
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
      const item = ALL_NAV.find((n) => n.key === key);
      if (item) {
        event.preventDefault();
        push(item.href);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [push, enabled]);
}

function ShellSkeleton({ label }: { label: string }) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]" aria-busy="true">
      <div className="hidden border-r border-border bg-panel lg:block" />
      <div className="mx-auto w-full max-w-6xl space-y-8 px-6 py-12">
        <p role="status" className="label-mono text-text-3">
          {label}
        </p>
        <Skeleton className="h-12 w-2/3" />
        <Skeleton className="h-28" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}
