'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { GITHUB_REPOS_MAX_PAGE, type GithubRepoListItem } from '@hiremind/shared';
import { Button, Combobox, Notice, Skeleton, type ComboboxOption } from '@hiremind/ui';
import { githubApi, githubErrorKind, type GithubErrorKind } from '@/lib/api/github';

type Load =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly kind: GithubErrorKind }
  | {
      readonly status: 'ready';
      readonly items: readonly GithubRepoListItem[];
      readonly page: number;
      readonly hasMore: boolean;
    };

/**
 * Selector del repo base: lista los repos que ve la instalación (páginas de 50, máx. 10) en un
 * combobox filtrable. "Cargar más" pide la página siguiente y la suma a la lista.
 */
export function RepoPicker({
  selectedId,
  manageUrl,
  busy,
  onSelect,
  onSessionLost,
}: {
  selectedId: number | null;
  /** Página de GitHub donde se da acceso a más repositorios a la app. */
  manageUrl: string;
  busy: boolean;
  onSelect: (repoId: number) => void;
  onSessionLost: () => void;
}) {
  const t = useTranslations('githubSettings.repo');
  const te = useTranslations('githubSettings.errors');
  const tc = useTranslations('common');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [page, setPage] = useState(1);
  const [nonce, setNonce] = useState(0);
  const [moreError, setMoreError] = useState<GithubErrorKind | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    githubApi
      .repos(page, controller.signal)
      .then((result) => {
        setMoreError(null);
        setLoad((prev) => {
          // Página 1 reemplaza; las siguientes se suman sin duplicar ids.
          const previous = prev.status === 'ready' && page > 1 ? prev.items : [];
          const seen = new Set(previous.map((r) => r.id));
          return {
            status: 'ready',
            items: [...previous, ...result.items.filter((r) => !seen.has(r.id))],
            page: result.page,
            hasMore: result.hasMore && result.page < GITHUB_REPOS_MAX_PAGE,
          };
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const kind = githubErrorKind(error);
        if (kind === 'session') {
          onSessionLost();
          return;
        }
        if (page > 1) setMoreError(kind);
        else setLoad({ status: 'error', kind });
      });
    return () => {
      controller.abort();
    };
  }, [page, nonce, onSessionLost]);

  const options = useMemo<ComboboxOption<string>[]>(
    () =>
      load.status === 'ready'
        ? load.items.map((repo) => ({
            value: String(repo.id),
            label: repo.fullName,
            detail: t('branch', { branch: repo.defaultBranch }),
            badge: repo.private ? t('private') : undefined,
          }))
        : [],
    [load, t],
  );

  if (load.status === 'loading') {
    return (
      <div aria-busy="true" className="space-y-2">
        <p role="status" className="label-mono text-text-3">
          {t('loadingRepos')}
        </p>
        <Skeleton className="h-10" />
      </div>
    );
  }
  if (load.status === 'error') {
    return (
      <div className="space-y-3">
        <Notice tone="fail">{te(load.kind)}</Notice>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setLoad({ status: 'loading' });
            setPage(1);
            setNonce((n) => n + 1);
          }}
        >
          {tc('retry')}
        </Button>
      </div>
    );
  }
  if (load.items.length === 0) {
    // Importar es opcional: sin repos visibles no es un bloqueo, solo se explica cómo habilitarlo.
    return (
      <div className="space-y-2">
        <p className="text-sm text-text-3">{t('noRepos')}</p>
        <a
          href={manageUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="label-mono text-amber-text underline underline-offset-4 hover:text-text-1"
        >
          {t('manageAccess')}
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Combobox
        id="github-repo"
        label={t('picker')}
        hint={t('pickerHint')}
        placeholder={t('placeholder')}
        emptyText={t('empty')}
        currentLabel={t('current')}
        options={options}
        value={selectedId === null ? null : String(selectedId)}
        busy={busy}
        onSelect={(value) => {
          onSelect(Number(value));
        }}
      />
      {moreError ? <Notice tone="fail">{te(moreError)}</Notice> : null}
      {load.hasMore ? (
        <Button
          variant="ghost"
          size="sm"
          loading={page > load.page && !moreError}
          onClick={() => {
            setPage(load.page + 1);
            setNonce((n) => n + 1);
          }}
        >
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}
