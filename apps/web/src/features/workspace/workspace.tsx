'use client';

import { motion, useReducedMotion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { SessionResponse } from '@hiremind/shared';
import { Button, HudFrame, MonoLabel, Notice, Skeleton, StatusIndicator, Tag } from '@hiremind/ui';
import { authApi } from '@/lib/api/auth';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { useApiErrorText } from '@/features/auth/use-form';
import { InviteMemberForm } from './invite-member-form';

type SessionState =
  | { status: 'loading' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; session: SessionResponse };

const EXPIRED_LOGIN = `/login?${new URLSearchParams({ next: '/app', reason: 'expired' }).toString()}`;

/**
 * Carcasa de /app. La sesión se carga en el cliente (GET /api/v1/auth/me por la reescritura):
 * así, si el access token caducó, el cliente de API puede refrescar y la API rota las cookies
 * directamente en el navegador. Un Server Component no podría: la cookie de refresh solo viaja a
 * /api/v1/auth y desde un render de servidor no se pueden escribir cookies.
 */
export function Workspace() {
  const t = useTranslations('app');
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    authApi
      .me(controller.signal)
      .then((session) => setState({ status: 'ready', session }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isApiError(error) && error.code === 'unauthorized') {
          router.replace(EXPIRED_LOGIN);
          return;
        }
        setState({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
      });
    return () => controller.abort();
  }, [router, attempt]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  if (state.status === 'loading') return <WorkspaceSkeleton label={t('loading')} />;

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

  return <Ready session={state.session} />;
}

function Ready({ session }: { session: SessionResponse }) {
  const t = useTranslations('app');
  const tr = useTranslations('roles');
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const reduce = useReducedMotion() ?? false;
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<ApiErrorCode | null>(null);
  const isOwner = session.role === 'OWNER';

  const logout = async () => {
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
  };

  // Se monta tras la hidratación: motion aplica estilos por JS y no choca con la CSP.
  const rise = (index: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 10 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.4, delay: index * 0.07, ease: [0.22, 1, 0.36, 1] as const },
        };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-10 border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
          <div className="flex min-w-0 items-center gap-4">
            <MonoLabel className="text-amber-text">HireMind</MonoLabel>
            <span aria-hidden className="h-4 w-px bg-border" />
            <span className="truncate font-condensed text-lg font-medium">
              {session.organization.name}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <StatusIndicator
              tone="pass"
              live
              label={t('sessionLabel')}
              className="hidden text-text-2 sm:inline-flex"
            />
            <Button variant="outline" size="sm" onClick={logout} loading={loggingOut}>
              {loggingOut ? t('loggingOut') : t('logout')}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-10 px-6 py-10">
        {logoutError ? <Notice tone="fail">{apiErrorText(logoutError)}</Notice> : null}

        <motion.section {...rise(0)} className="space-y-3">
          <MonoLabel className="block text-amber-text">00 // {t('metaTitle')}</MonoLabel>
          <h1 className="font-condensed text-4xl font-semibold tracking-tight sm:text-6xl">
            {t('greeting', { name: session.user.name })}
          </h1>
          <p className="max-w-2xl text-lg text-text-2">
            {t('summary', { organization: session.organization.name })}
          </p>
        </motion.section>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <motion.div {...rise(1)} className="space-y-6">
            <HudFrame className="p-6">
              <MonoLabel className="mb-4 block">{t('sessionLabel')}</MonoLabel>
              <dl className="divide-y divide-border">
                <Row label={t('operator')}>
                  <span className="block truncate">{session.user.name}</span>
                  <span className="block truncate font-mono text-xs text-text-3">
                    {session.user.email}
                  </span>
                </Row>
                <Row label={t('organization')}>{session.organization.name}</Row>
                <Row label={t('slug')}>
                  <code className="font-mono text-sm text-candidate">
                    {session.organization.slug}
                  </code>
                </Row>
                <Row label={t('role')}>
                  <Tag tone={isOwner ? 'amber' : 'candidate'}>{tr(session.role)}</Tag>
                </Row>
              </dl>
            </HudFrame>
            <div className="border border-dashed border-border p-5">
              <MonoLabel className="block">{t('nextUp')}</MonoLabel>
              <p className="mt-1 font-condensed text-xl font-medium text-text-2">
                {t('nextUpBody')}
              </p>
            </div>
          </motion.div>

          <motion.section {...rise(2)} className="border border-border bg-panel p-6">
            {isOwner ? (
              <InviteMemberForm orgId={session.organization.id} />
            ) : (
              <Notice tone="info">{t('invite.ownerOnly')}</Notice>
            )}
          </motion.section>
        </div>
      </main>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-4 py-3">
      <dt className="label-mono text-text-3">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function WorkspaceSkeleton({ label }: { label: string }) {
  return (
    <div className="mx-auto max-w-6xl space-y-10 px-6 py-24" aria-busy="true">
      <p role="status" className="label-mono text-text-3">
        {label}
      </p>
      <Skeleton className="h-14 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[5fr_7fr]">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}
