'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { Job } from '@hiremind/shared';
import { buttonVariants, DataTable, PageHeader, StatusChip, Tag } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { CareersLinkPanel } from '@/features/careers/careers-link-panel';
import { useSession } from '@/features/shell/session-context';
import { ListLoadMore } from '@/features/shell/list-load-more';
import { useCursorList } from '@/features/shell/use-cursor-list';
import { hiringApi } from '@/lib/api/hiring';
import { jobTone } from '@/lib/hiring/status';

/** Vacantes por página: la lista se lee de un vistazo y "Cargar más" trae el resto. */
const JOBS_PAGE_SIZE = 10;

export function JobsList() {
  const t = useTranslations('jobs');
  const tl = useTranslations('jobs.levels');
  const ts = useTranslations('jobs.statuses');
  const { organization } = useSession();
  const dates = useDateFormat();
  const list = useCursorList(`jobs:${organization.id}`, (cursor, signal) =>
    hiringApi.listJobs(organization.id, signal, { cursor, limit: JOBS_PAGE_SIZE }),
  );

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
      <LoadState resource={list.resource} onRetry={list.reload} loadingLabel={t('loading')}>
        {(jobs) => (
          <div data-tour="jobs-table">
            <DataTable<Job>
              caption={t('tableCaption')}
              rows={jobs}
              loadingRows={list.loadingMore ? 3 : 0}
              rowKey={(job) => job.id}
              empty={
                <span className="space-y-3">
                  <span className="block">{t('empty')}</span>
                  <Link
                    href="/app/jobs/new"
                    className="font-mono text-xs text-amber-text underline"
                  >
                    {t('emptyCta')}
                  </Link>
                </span>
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
            <ListLoadMore list={list} />
          </div>
        )}
      </LoadState>
    </div>
  );
}
