'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { JOB_SEARCH_MAX, type Job } from '@hiremind/shared';
import {
  buttonVariants,
  DataTable,
  PageHeader,
  Pager,
  SearchInput,
  SegmentedControl,
  StatusChip,
  Tag,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { CareersLinkPanel } from '@/features/careers/careers-link-panel';
import { useSession } from '@/features/shell/session-context';
import { useCursorList } from '@/features/shell/use-cursor-list';
import { usePagedList } from '@/features/shell/use-paged-list';
import { hiringApi } from '@/lib/api/hiring';
import { jobTone } from '@/lib/hiring/status';

/** Vacantes por página. */
const JOBS_PAGE_SIZE = 10;
const SEARCH_DEBOUNCE_MS = 250;
const STATUS_FILTERS = ['all', 'OPEN', 'DRAFT', 'CLOSED'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

export function JobsList() {
  const t = useTranslations('jobs');
  const tl = useTranslations('jobs.levels');
  const ts = useTranslations('jobs.statuses');
  const { organization } = useSession();
  const dates = useDateFormat();
  const tp = useTranslations('common.pager');
  const uid = useId();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  // La búsqueda espera a que se deje de escribir para no pedir una lista por tecla.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(query.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [query]);
  const listKey = `jobs:${organization.id}:${status}:${search}`;
  const list = useCursorList(listKey, (cursor, signal) =>
    hiringApi.listJobs(organization.id, signal, {
      status: status === 'all' ? undefined : status,
      q: search || undefined,
      cursor,
      limit: JOBS_PAGE_SIZE,
    }),
  );
  const paged = usePagedList(listKey, list, JOBS_PAGE_SIZE);
  const filtered = search !== '' || status !== 'all';

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Link href="/app/jobs/new" className={buttonVariants({ size: 'md' })}>
            + {t('new')}
          </Link>
        }
      />
      {/* La página pública de empleos se gestiona desde donde se publican las vacantes. */}
      <CareersLinkPanel />
      <search aria-label={t('filters.label')} className="flex flex-wrap items-end gap-4">
        <div className="flex min-w-0 flex-1 items-stretch border border-control bg-panel sm:max-w-md">
          <SearchInput
            id={`${uid}-q`}
            label={t('filters.search')}
            placeholder={t('filters.placeholder')}
            clearLabel={t('filters.clear')}
            shortcut="/"
            maxLength={JOB_SEARCH_MAX}
            value={query}
            onValueChange={setQuery}
            className="min-w-0 flex-1"
          />
        </div>
        <div className="overflow-x-auto">
          <SegmentedControl<StatusFilter>
            name="jobs-status-filter"
            legend={t('filters.status')}
            size="sm"
            className="min-w-max"
            value={status}
            onChange={setStatus}
            options={STATUS_FILTERS.map((value) => ({
              value,
              label: value === 'all' ? t('filters.all') : ts(value),
            }))}
          />
        </div>
      </search>
      <LoadState resource={list.resource} onRetry={list.reload} loadingLabel={t('loading')}>
        {() => (
          <div data-tour="jobs-table" className="space-y-3">
            <DataTable<Job>
              caption={t('tableCaption')}
              rows={paged.rows}
              rowKey={(job) => job.id}
              empty={
                filtered ? (
                  t('filters.empty')
                ) : (
                  <span className="space-y-3">
                    <span className="block">{t('empty')}</span>
                    <Link
                      href="/app/jobs/new"
                      className="font-mono text-xs text-amber-text underline"
                    >
                      {t('emptyCta')}
                    </Link>
                  </span>
                )
              }
              columns={[
                {
                  id: 'title',
                  header: t('columns.title'),
                  rowHeader: true,
                  cell: (job) => (
                    <Link
                      href={`/app/jobs/${job.id}`}
                      className="font-medium text-foreground after:absolute after:inset-0 hover:text-amber-text focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring"
                    >
                      {job.title}
                    </Link>
                  ),
                },
                {
                  id: 'category',
                  header: t('columns.category'),
                  cell: (job) => (
                    <Tag tone={job.category === 'ENGINEERING' ? 'neutral' : 'amber'}>
                      {t(`categories.${job.category}`)}
                    </Tag>
                  ),
                },
                {
                  id: 'level',
                  header: t('columns.level'),
                  cell: (job) => <span className="font-mono text-xs">{tl(job.level)}</span>,
                },
                {
                  id: 'stack',
                  header: t('columns.stack'),
                  className: 'hidden md:table-cell',
                  cell: (job) => (
                    <span className="flex flex-wrap gap-1.5">
                      {job.stack.slice(0, 3).map((item) => (
                        <Tag key={item}>{item}</Tag>
                      ))}
                      {job.stack.length > 3 ? (
                        <span className="font-mono text-xs text-text-3">
                          +{job.stack.length - 3}
                        </span>
                      ) : null}
                    </span>
                  ),
                },
                {
                  id: 'template',
                  header: t('columns.template'),
                  className: 'hidden sm:table-cell',
                  cell: (job) => (
                    <span className="font-mono text-xs text-text-2">
                      {t(`templates.${job.template}`)} · {job.challengeMinutes}′
                    </span>
                  ),
                },
                {
                  id: 'status',
                  header: t('columns.status'),
                  cell: (job) => <StatusChip tone={jobTone(job.status)} label={ts(job.status)} />,
                },
                {
                  id: 'updated',
                  header: t('columns.updated'),
                  className: 'hidden lg:table-cell whitespace-nowrap text-text-3 font-mono text-xs',
                  cell: (job) => dates.date(job.updatedAt),
                },
              ]}
            />
            {paged.pages > 1 || paged.page > 1 ? (
              <Pager
                page={paged.page}
                pages={paged.pages}
                onPage={paged.go}
                label={t('filters.pagerLabel')}
                labels={{
                  prev: tp('prev'),
                  next: tp('next'),
                  status: paged.loadingNext
                    ? tp('loading')
                    : list.moreError
                      ? tp('error')
                      : tp('status', { page: paged.page }),
                }}
              />
            ) : null}
          </div>
        )}
      </LoadState>
    </div>
  );
}
