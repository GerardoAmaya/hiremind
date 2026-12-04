'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { Candidate } from '@hiremind/shared';
import { buttonVariants, DataTable, PageHeader, StatusChip, Tag } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { profileTone } from '@/lib/hiring/status';

export function CandidatesList() {
  const t = useTranslations('candidates');
  const tl = useTranslations('jobs.levels');
  const { organization } = useSession();
  const dates = useDateFormat();
  const { state, reload } = useResource(`candidates:${organization.id}`, (signal) =>
    hiringApi.listCandidates(organization.id, signal),
  );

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
      <LoadState resource={state} onRetry={reload} loadingLabel={t('loading')}>
        {(candidates) => (
          <div data-tour="candidates-table">
            <DataTable<Candidate>
              caption={t('tableCaption')}
              rows={candidates}
              rowKey={(c) => c.id}
              empty={
                <span className="space-y-3">
                  <span className="block">{t('empty')}</span>
                  <Link
                    href="/app/candidates/new"
                    className="font-mono text-xs text-amber-text underline"
                  >
                    {t('emptyCta')}
                  </Link>
                </span>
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
                  id: 'created',
                  header: t('columns.created'),
                  className: 'hidden lg:table-cell whitespace-nowrap font-mono text-xs text-text-3',
                  cell: (c) => dates.date(c.createdAt),
                },
              ]}
            />
          </div>
        )}
      </LoadState>
    </div>
  );
}
