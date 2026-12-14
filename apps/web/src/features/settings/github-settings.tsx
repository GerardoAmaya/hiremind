'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GithubConnection } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  ConfirmDialog,
  HudFrame,
  LockGlyph,
  Notice,
  PageHeader,
  Skeleton,
  StatusChip,
  Tag,
  Toast,
  type StatusChipTone,
  type ToastTone,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { EXPIRED_LOGIN, useResource } from '@/features/shell/use-resource';
import {
  GITHUB_INSTALL_PATH,
  githubApi,
  githubErrorKind,
  type GithubErrorKind,
} from '@/lib/api/github';
import { stripSetupQuery, type SetupNotice } from '@/lib/github/github';
import { TemplateLibrary } from './template-library';
import { DemoLockNotice } from '@/features/demo/demo-banner';
import { useDemo } from '@/features/demo/demo-context';

type ToastState = { id: string; tone: ToastTone; title: string; body?: string } | null;

const STATUS_TONE: Record<GithubConnection['status'], StatusChipTone> = {
  ACTIVE: 'pass',
  SUSPENDED: 'amber',
  REVOKED: 'fail',
};

/**
 * Ajustes → Integraciones → GitHub (F4.6). El OWNER conecta (o desconecta) la organización de GitHub
 * y administra la biblioteca de plantillas importadas. Los repos se crean solos en su organización. El RECRUITER solo lee
 * (la API también lo exige: los PUT y el DELETE son exclusivos del dueño).
 *
 * `setupNotice` llega del callback de instalación (`?result=…`): se anuncia con un toast y se quita
 * de la URL para que recargar no lo repita.
 */
export function GithubSettings({ setupNotice }: { setupNotice: SetupNotice | null }) {
  const t = useTranslations('githubSettings');
  const session = useSession();
  const router = useRouter();
  const canEdit = session.role === 'OWNER';
  const { state, reload, replace } = useResource('github:connection', (signal) =>
    githubApi.connection(signal),
  );
  const [toast, setToast] = useState<ToastState>(null);
  const toastSeq = useRef(0);

  const notify = useCallback((tone: ToastTone, title: string, body?: string) => {
    toastSeq.current += 1;
    setToast({ id: `t${toastSeq.current}`, tone, title, ...(body ? { body } : {}) });
  }, []);
  const dismiss = useCallback(() => {
    setToast(null);
  }, []);
  const sessionLost = useCallback(() => {
    router.replace(EXPIRED_LOGIN(window.location.pathname));
  }, [router]);

  // Aviso del callback: una sola vez al montar; luego se limpia la query (sin recargar ni navegar).
  const handledSetup = useRef(false);
  useEffect(() => {
    if (!setupNotice || handledSetup.current) return;
    handledSetup.current = true;
    if (setupNotice.kind === 'connected') {
      notify('pass', t('toast.connected'), t('toast.connectedBody'));
    } else {
      notify('fail', t('toast.errorTitle'), t(`toast.reasons.${setupNotice.reason}`));
    }
    window.history.replaceState(window.history.state, '', stripSetupQuery(window.location.href));
  }, [setupNotice, notify, t]);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={t('eyebrow')} title={t('title')} lede={t('lede')} />
      {canEdit ? null : (
        <Notice tone="info" label={t('readOnlyLabel')}>
          {t('readOnly')}
        </Notice>
      )}
      <LoadState
        resource={state}
        onRetry={reload}
        loadingLabel={t('loading')}
        skeleton={
          <div className="space-y-4">
            <Skeleton className="h-28" />
            <Skeleton className="h-56" />
          </div>
        }
      >
        {(data) =>
          !data.enabled ? (
            <NotConnected enabled={false} canEdit={canEdit} />
          ) : data.connection ? (
            <Connected
              connection={data.connection}
              canEdit={canEdit}
              notify={notify}
              onSessionLost={sessionLost}
              onChange={(connection) => {
                replace({ enabled: true, connection });
              }}
              onRefresh={reload}
            />
          ) : (
            <NotConnected enabled canEdit={canEdit} />
          )
        }
      </LoadState>
      <Toast toast={toast} dismissLabel={t('toast.dismiss')} onDismiss={dismiss} />
    </div>
  );
}

/** Glifo de rama de git dibujado en línea (sin fuentes de íconos ni emoji). */
function BranchGlyph({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      className={className}
    >
      <circle cx="4.5" cy="3.5" r="1.75" />
      <circle cx="4.5" cy="12.5" r="1.75" />
      <circle cx="11.5" cy="5.5" r="1.75" />
      <path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-2 3-5.25 3.75" />
    </svg>
  );
}

function NotConnected({ enabled, canEdit }: { enabled: boolean; canEdit: boolean }) {
  const t = useTranslations('githubSettings.connect');
  // En una empresa demo la API bloquea GitHub (demo_feature_disabled): se explica en lugar del botón.
  const demo = useDemo();
  const steps = ['install', 'vacancy', 'candidates', 'templates'] as const;
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <HudFrame className="space-y-6 p-6">
        <div className="space-y-2">
          <p className="flex items-center gap-3 font-condensed text-2xl font-semibold">
            <BranchGlyph className="size-6 text-amber-text" />
            {t('title')}
          </p>
          <p className="max-w-prose text-text-2">{t('body')}</p>
        </div>
        <section aria-labelledby="github-steps" className="space-y-3">
          <h2 id="github-steps" className="label-mono text-text-3">
            {t('stepsLabel')}
          </h2>
          <ol className="space-y-2">
            {steps.map((step, index) => (
              <li key={step} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-sm">
                <span className="font-mono text-xs leading-6 text-amber-text">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span className="leading-6 text-text-2">{t(`steps.${step}`)}</span>
              </li>
            ))}
          </ol>
        </section>
        <div className="space-y-3 border-t border-border pt-5">
          {demo ? (
            <>
              <DemoLockNotice feature="github" />
              <Button size="lg" disabled>
                {t('action')}
              </Button>
            </>
          ) : !enabled ? (
            <>
              <Notice tone="warn" label={t('disabledTitle')}>
                {t('disabled')}
              </Notice>
              <Button size="lg" disabled>
                {t('action')}
              </Button>
            </>
          ) : canEdit ? (
            <>
              {/* Navegación completa: la API responde 302 hacia GitHub y fija la cookie de estado. */}
              <a href={GITHUB_INSTALL_PATH} className={buttonVariants({ size: 'lg' })}>
                {t('action')} →
              </a>
              <p className="text-xs text-text-3">{t('actionHint')}</p>
            </>
          ) : (
            <Notice tone="info">{t('ownerOnly')}</Notice>
          )}
        </div>
      </HudFrame>
      <aside
        aria-labelledby="github-privacy"
        className="relative self-start border border-dashed border-pass/50 bg-panel p-5"
      >
        <h2 id="github-privacy" className="label-mono flex items-center gap-2 text-pass">
          <LockGlyph />
          {t('privacyTitle')}
        </h2>
        <p className="mt-3 text-sm text-text-2">{t('privacy')}</p>
        <p className="mt-3 font-condensed text-lg font-medium">{t('privacyQuote')}</p>
      </aside>
    </div>
  );
}

type Busy = 'disconnect' | null;

function Connected({
  connection,
  canEdit,
  notify,
  onChange,
  onRefresh,
  onSessionLost,
}: {
  connection: GithubConnection;
  canEdit: boolean;
  notify: (tone: ToastTone, title: string, body?: string) => void;
  onChange: (connection: GithubConnection | null) => void;
  onRefresh: () => void;
  onSessionLost: () => void;
}) {
  const t = useTranslations('githubSettings');
  const dates = useDateFormat();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<GithubErrorKind | null>(null);
  const [confirm, setConfirm] = useState(false);
  const active = connection.status === 'ACTIVE';
  const editable = canEdit && active;

  const handle = (kind: GithubErrorKind) => {
    if (kind === 'session') {
      onSessionLost();
      return;
    }
    setError(kind);
    // El estado cambió en el servidor: se vuelve a pedir para mostrar el real.
    if (kind === 'conflict' || kind === 'not_found') onRefresh();
  };

  const disconnect = async () => {
    setBusy('disconnect');
    setError(null);
    try {
      await githubApi.disconnect();
      setConfirm(false);
      notify('info', t('toast.disconnected'), t('toast.disconnectedBody'));
      onChange(null);
    } catch (e) {
      setConfirm(false);
      handle(githubErrorKind(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-8">
      <div aria-live="polite">
        {error ? <Notice tone="fail">{t(`errors.${error}`)}</Notice> : null}
      </div>

      {/* Cuenta y estado */}
      <section
        aria-labelledby="github-account"
        className="grid grid-cols-1 gap-4 border border-border bg-panel p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
      >
        <div className="min-w-0 space-y-2">
          <h2 id="github-account" className="label-mono text-text-3">
            {t('account.title')}
          </h2>
          <p className="flex flex-wrap items-center gap-3">
            <BranchGlyph className="size-5 text-amber-text" />
            <span className="truncate font-mono text-xl">{connection.accountLogin}</span>
            <Tag>{t(`account.types.${connection.accountType}`)}</Tag>
          </p>
          <p className="font-mono text-xs text-text-3">
            {t('account.since', { date: dates.date(connection.createdAt) })}
          </p>
        </div>
        <div className="flex items-center gap-2 sm:justify-end">
          <span className="sr-only">{t('account.statusLabel')}:</span>
          <StatusChip
            tone={STATUS_TONE[connection.status]}
            label={t(`account.statuses.${connection.status}`)}
          />
        </div>
        {connection.status === 'SUSPENDED' ? (
          <Notice tone="warn" className="sm:col-span-2">
            {t('account.suspended')}
          </Notice>
        ) : connection.status === 'REVOKED' ? (
          <Notice tone="fail" className="sm:col-span-2">
            {t('account.revoked')}
          </Notice>
        ) : null}
      </section>

      {/* Qué te da conectar */}
      <section aria-labelledby="github-explain" className="space-y-3">
        <h2 id="github-explain" className="label-mono text-text-3">
          {t('explain.title')}
        </h2>
        <ul className="space-y-2 text-sm text-text-2">
          {(['vacancy', 'candidates', 'private'] as const).map((key) => (
            <li key={key} className="border-l-2 border-amber/60 pl-3">
              {t(`explain.${key}`)}
            </li>
          ))}
        </ul>
      </section>

      <TemplateLibrary
        accountLogin={connection.accountLogin}
        manageUrl={
          connection.accountType === 'Organization'
            ? `https://github.com/organizations/${encodeURIComponent(connection.accountLogin)}/settings/installations`
            : 'https://github.com/settings/installations'
        }
        editable={editable}
        canEdit={canEdit}
        notify={notify}
        onSessionLost={onSessionLost}
      />

      {canEdit ? (
        <section
          aria-labelledby="github-disconnect-title"
          className="flex flex-col gap-4 border border-fail/40 bg-panel p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-1">
            <h2 id="github-disconnect-title" className="label-mono text-fail">
              {t('disconnect.title')}
            </h2>
            <p className="text-sm text-text-2">{t('disconnect.body')}</p>
          </div>
          <Button
            variant="danger"
            disabled={busy !== null}
            onClick={() => {
              setConfirm(true);
            }}
            className="shrink-0"
          >
            {t('disconnect.action')}
          </Button>
        </section>
      ) : null}

      <ConfirmDialog
        open={confirm}
        title={t('disconnect.confirmTitle')}
        confirmLabel={t('disconnect.confirm')}
        cancelLabel={t('disconnect.cancel')}
        tone="danger"
        busy={busy === 'disconnect'}
        onConfirm={() => void disconnect()}
        onCancel={() => {
          setConfirm(false);
        }}
      >
        {t('disconnect.confirmBody', { account: connection.accountLogin })}
      </ConfirmDialog>
    </div>
  );
}
