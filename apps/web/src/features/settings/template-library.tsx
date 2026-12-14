'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import type { GithubTemplate } from '@hiremind/shared';
import { Button, ConfirmDialog, Notice, Skeleton, StatusChip } from '@hiremind/ui';
import { githubApi, githubErrorKind, type GithubErrorKind } from '@/lib/api/github';
import { RepoPicker } from './repo-picker';
import { RepoValidation } from './repo-validation';

type Load =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly kind: GithubErrorKind }
  | { readonly status: 'ready'; readonly items: readonly GithubTemplate[]; readonly max: number };

type Busy =
  | { readonly kind: 'import' }
  | { readonly kind: 'revalidate' | 'remove'; readonly id: string }
  | null;

/**
 * Plantillas de la organización: la empresa importa repos suyos (que ve la instalación), se
 * validan con hiremind.yml y quedan disponibles para elegir en cada vacante. Solo el OWNER escribe.
 */
export function TemplateLibrary({
  accountLogin,
  manageUrl,
  editable,
  canEdit,
  notify,
  onSessionLost,
}: {
  accountLogin: string;
  manageUrl: string;
  editable: boolean;
  canEdit: boolean;
  notify: (tone: 'pass' | 'warn' | 'info', title: string, body?: string) => void;
  onSessionLost: () => void;
}) {
  const t = useTranslations('githubSettings.templates');
  const tt = useTranslations('githubSettings.toast');
  const te = useTranslations('githubSettings.errors');
  const tc = useTranslations('common');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<GithubErrorKind | null>(null);
  const [removing, setRemoving] = useState<GithubTemplate | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    githubApi
      .templates(controller.signal)
      .then((result) => {
        setLoad({ status: 'ready', items: result.items, max: result.max });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        const kind = githubErrorKind(e);
        if (kind === 'session') onSessionLost();
        else setLoad({ status: 'error', kind });
      });
    return () => {
      controller.abort();
    };
  }, [nonce, onSessionLost]);

  const fail = useCallback(
    (e: unknown) => {
      const kind = githubErrorKind(e);
      if (kind === 'session') {
        onSessionLost();
        return;
      }
      setError(kind);
      if (kind === 'conflict' || kind === 'not_found') setNonce((n) => n + 1);
    },
    [onSessionLost],
  );

  const report = (template: GithubTemplate) => {
    const repo = template.repo.fullName;
    if (template.lastValidation?.ok) {
      notify('pass', tt('templateImported'), tt('templateImportedBody', { repo }));
    } else {
      notify('warn', tt('templateInvalid'), tt('templateInvalidBody', { repo }));
    }
  };

  const importRepo = async (repoId: number) => {
    setBusy({ kind: 'import' });
    setError(null);
    try {
      report(await githubApi.importTemplate(repoId));
      setNonce((n) => n + 1);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const revalidate = async (template: GithubTemplate) => {
    setBusy({ kind: 'revalidate', id: template.id });
    setError(null);
    try {
      report(await githubApi.revalidateTemplate(template.id));
      setNonce((n) => n + 1);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (template: GithubTemplate) => {
    setBusy({ kind: 'remove', id: template.id });
    setError(null);
    try {
      await githubApi.removeTemplate(template.id);
      setRemoving(null);
      notify('info', tt('templateRemoved'));
      setNonce((n) => n + 1);
    } catch (e) {
      setRemoving(null);
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const items = load.status === 'ready' ? load.items : [];
  const max = load.status === 'ready' ? load.max : 10;
  const full = items.length >= max;

  return (
    <section aria-label={t('title')}>
      {/* Cerrado si no hay plantillas: la pantalla queda solo con la conexión. */}
      <details
        key={items.length > 0 ? 'open' : 'closed'}
        open={items.length > 0}
        className="group/adv"
      >
        <summary className="label-mono flex cursor-pointer items-center gap-2 text-text-3 hover:text-foreground">
          <span
            aria-hidden
            className="text-amber-text transition-transform group-open/adv:rotate-90"
          >
            ›
          </span>
          {t('advanced')}
        </summary>
        <div className="mt-4 space-y-4">
          <div className="space-y-1 border-b border-border pb-3">
            <h2 id="github-templates-title" className="label-mono text-text-3">
              {t('title')} <span className="text-text-3">· {t('optional')}</span>
            </h2>
            <p className="text-sm text-text-2">{t('lede')}</p>
          </div>
          <div aria-live="polite">{error ? <Notice tone="fail">{te(error)}</Notice> : null}</div>

          {load.status === 'loading' ? (
            <Skeleton className="h-24" />
          ) : load.status === 'error' ? (
            <div className="space-y-3">
              <Notice tone="fail">{te(load.kind)}</Notice>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoad({ status: 'loading' });
                  setNonce((n) => n + 1);
                }}
              >
                {tc('retry')}
              </Button>
            </div>
          ) : (
            <>
              <p className="font-mono text-xs text-text-3">
                {t('count', { count: items.length, max })}
              </p>
              {items.length === 0 ? (
                <p className="border border-dashed border-border p-4 text-sm text-text-2">
                  {t('empty')}
                </p>
              ) : (
                <ul className="space-y-3">
                  {items.map((template) => (
                    <li key={template.id} className="space-y-3 border border-border bg-panel p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="min-w-0 space-y-0.5">
                          <a
                            href={`https://github.com/${template.repo.fullName
                              .split('/')
                              .map(encodeURIComponent)
                              .join('/')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block truncate font-mono text-sm underline-offset-4 hover:text-amber-text hover:underline"
                          >
                            {template.repo.fullName} <span aria-hidden>↗</span>
                          </a>
                          <span className="block font-mono text-xs text-text-3">
                            {t('branch', { branch: template.repo.defaultBranch })}
                          </span>
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusChip
                            tone={template.lastValidation?.ok ? 'pass' : 'amber'}
                            label={template.lastValidation?.ok ? t('valid') : t('invalid')}
                          />
                          {editable ? (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                loading={busy?.kind === 'revalidate' && busy.id === template.id}
                                disabled={busy !== null}
                                onClick={() => void revalidate(template)}
                              >
                                {t('revalidate')}
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={busy !== null}
                                onClick={() => {
                                  setRemoving(template);
                                }}
                              >
                                {t('remove')}
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </div>
                      <details
                        className="group/val"
                        open={items.length === 1 || !template.lastValidation?.ok}
                      >
                        <summary className="label-mono flex cursor-pointer items-center gap-2 text-text-3 hover:text-foreground">
                          <span
                            aria-hidden
                            className="text-amber-text transition-transform group-open/val:rotate-90"
                          >
                            ›
                          </span>
                          {t('details')}
                        </summary>
                        <div className="mt-3">
                          <RepoValidation
                            validation={template.lastValidation}
                            repoFullName={template.repo.fullName}
                            defaultBranch={template.repo.defaultBranch}
                            accountLogin={accountLogin}
                          />
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
              )}

              {editable ? (
                full ? (
                  <Notice tone="info">{t('full')}</Notice>
                ) : (
                  <div className="space-y-2">
                    <h3 className="label-mono text-text-3">{t('import')}</h3>
                    <p className="text-sm text-text-2">{t('importHint')}</p>
                    <RepoPicker
                      selectedId={null}
                      manageUrl={manageUrl}
                      busy={busy?.kind === 'import'}
                      onSelect={(id) => void importRepo(id)}
                      onSessionLost={onSessionLost}
                    />
                    {busy?.kind === 'import' ? (
                      <p role="status" className="label-mono text-amber-text">
                        {t('importing')}
                      </p>
                    ) : null}
                  </div>
                )
              ) : canEdit ? (
                <Notice tone="info">{t('inactive')}</Notice>
              ) : (
                <Notice tone="info">{t('readOnly')}</Notice>
              )}
            </>
          )}

          <ConfirmDialog
            open={removing !== null}
            title={t('removeTitle')}
            confirmLabel={t('removeConfirm')}
            cancelLabel={t('removeCancel')}
            tone="danger"
            busy={busy?.kind === 'remove'}
            onConfirm={() => {
              if (removing) void remove(removing);
            }}
            onCancel={() => {
              setRemoving(null);
            }}
          >
            {t('removeBody', { repo: removing?.repo.fullName ?? '' })}
          </ConfirmDialog>
        </div>
      </details>
    </section>
  );
}
