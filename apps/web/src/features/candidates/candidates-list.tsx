'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { CANDIDATE_SEARCH_MAX, type CandidateListItem } from '@hiremind/shared';
import {
  buttonVariants,
  Checkbox,
  DataTable,
  PageHeader,
  SearchInput,
  StatusChip,
  Tag,
} from '@hiremind/ui';
import { DecisionChip } from '@/features/interviews/decision-controls';
import { useDateFormat } from '@/features/shell/format';
import { ListLoadMore } from '@/features/shell/list-load-more';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useCursorList } from '@/features/shell/use-cursor-list';
import { hiringApi } from '@/lib/api/hiring';
import { profileTone } from '@/lib/hiring/status';

type Row = CandidateListItem;

/** Espera tras la última tecla antes de buscar en la API (sin una petición por letra). */
const SEARCH_DEBOUNCE_MS = 250;

/** Refleja un filtro en la URL (compartible) sin recargar la página. */
function setSearchParam(name: string, value: string | null) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  window.history.replaceState(window.history.state, '', url);
}

/**
 * `initialShowArchived` sale de `?archived=1` (la paleta de comandos lo usa). La búsqueda vive
 * solo en el estado del cliente: es el nombre o correo de una persona y no debe quedar en la URL
 * (historial ni registros de peticiones). Lista paginada por cursor: cambiar un filtro vuelve a
 * la primera página.
 */
export function CandidatesList({ initialShowArchived = false }: { initialShowArchived?: boolean }) {
  const t = useTranslations('candidates');
  const tl = useTranslations('jobs.levels');
  const { organization } = useSession();
  const dates = useDateFormat();
  const uid = useId();
  const [showArchived, setShowArchived] = useState(initialShowArchived);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(query.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [query]);

  const list = useCursorList(
    `candidates:${organization.id}:${showArchived ? 'all' : 'active'}:${search}`,
    (cursor, signal) =>
      hiringApi.listCandidates(organization.id, signal, {
        includeArchived: showArchived,
        q: search || undefined,
        cursor,
      }),
  );

  const toggleArchived = (next: boolean) => {
    setShowArchived(next);
    setSearchParam('archived', next ? '1' : null);
  };

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Link href="/app/candidates/new" className={buttonVariants()}>
            + {t('upload')}
          </Link>
        }
      />
      <search aria-label={t('search.label')} className="space-y-4">
        <div className="flex items-stretch border border-control bg-panel sm:max-w-md">
          <SearchInput
            id={`${uid}-q`}
            label={t('search.label')}
            placeholder={t('search.placeholder')}
            clearLabel={t('search.clear')}
            shortcut="/"
            maxLength={CANDIDATE_SEARCH_MAX}
            value={query}
            onValueChange={setQuery}
            className="min-w-0 flex-1"
          />
        </div>
        {/* Siempre montado (solo cambia el texto) para que el lector de pantalla anuncie el
            resultado de cada búsqueda; la tabla se vuelve a montar con cada filtro. */}
        <p role="status" aria-live="polite" className="label-mono min-h-4 text-text-3">
          {search === '' || list.resource.status === 'error'
            ? ''
            : list.resource.status === 'loading'
              ? t('search.searching')
              : list.hasMore
                ? t('search.resultsMore', { count: list.items.length, q: search })
                : t('search.results', { count: list.items.length, q: search })}
        </p>
        <Checkbox
          id="candidates-show-archived"
          label={t('showArchived')}
          detail={t('showArchivedDetail')}
          checked={showArchived}
          onChange={(event) => {
            toggleArchived(event.target.checked);
          }}
        />
      </search>
      <LoadState resource={list.resource} onRetry={list.reload} loadingLabel={t('loading')}>
        {(candidates) => (
          <div data-tour="candidates-table">
            <DataTable<Row>
              caption={t('tableCaption')}
              rows={candidates}
              rowKey={(c) => c.id}
              loadingRows={list.loadingMore ? 3 : 0}
              empty={
                search ? (
                  t('search.empty', { q: search })
                ) : (
                  <span className="space-y-3">
                    <span className="block">{t('empty')}</span>
                    <Link
                      href="/app/candidates/new"
                      className="font-mono text-xs text-amber-text underline"
                    >
                      {t('emptyCta')}
                    </Link>
                  </span>
                )
              }
              columns={[
                {
                  id: 'name',
                  header: t('columns.name'),
                  rowHeader: true,
                  cell: (c) => (
                    <span className="block min-w-0">
                      <Link
                        href={`/app/candidates/${c.id}`}
                        className="font-medium text-foreground after:absolute after:inset-0 hover:text-amber-text focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring"
                      >
                        {c.name}
                      </Link>
                      <span className="block truncate font-mono text-xs text-text-3">
                        {c.email}
                      </span>
                      {c.archivedAt ? (
                        <StatusChip tone="neutral" label={t('archived')} className="mt-1" />
                      ) : null}
                    </span>
                  ),
                },
                {
                  id: 'headline',
                  header: t('columns.headline'),
                  className: 'hidden md:table-cell max-w-xs',
                  cell: (c) =>
                    c.profile ? (
                      <span className="line-clamp-2 text-text-2">{c.profile.headline}</span>
                    ) : (
                      <span className="font-mono text-xs text-text-3">—</span>
                    ),
                },
                {
                  id: 'seniority',
                  header: t('columns.seniority'),
                  className: 'hidden sm:table-cell',
                  cell: (c) =>
                    c.profile ? (
                      <Tag tone="candidate">{tl(c.profile.seniority)}</Tag>
                    ) : (
                      <span className="font-mono text-xs text-text-3">—</span>
                    ),
                },
                {
                  id: 'profile',
                  header: t('columns.profile'),
                  cell: (c) => (
                    <StatusChip
                      tone={profileTone(c.profileStatus)}
                      label={t(`profileStatus.${c.profileStatus}`)}
                      live={c.profileStatus === 'PENDING'}
                    />
                  ),
                },
                {
                  id: 'decision',
                  header: t('columns.decision'),
                  className: 'hidden md:table-cell',
                  cell: (c) =>
                    c.latestDecision ? (
                      <DecisionChip decision={c.latestDecision} />
                    ) : (
                      <span className="font-mono text-xs text-text-3">—</span>
                    ),
                },
                {
                  id: 'created',
                  header: t('columns.created'),
                  className: 'hidden lg:table-cell whitespace-nowrap font-mono text-xs text-text-3',
                  cell: (c) => dates.date(c.createdAt),
                },
              ]}
            />
            <ListLoadMore list={list} />
          </div>
        )}
      </LoadState>
    </div>
  );
}
