'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Candidate, HiringDecision } from '@hiremind/shared';
import { buttonVariants, Checkbox, DataTable, PageHeader, StatusChip, Tag } from '@hiremind/ui';
import { DecisionChip } from '@/features/interviews/decision-controls';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { profileTone } from '@/lib/hiring/status';

type Row = Candidate & { latestDecision: HiringDecision | null };

/** Decisión de la entrevista más reciente de cada candidato (la lista llega de la más nueva). */
function withLatestDecision(
  candidates: Candidate[],
  interviews: { candidateId: string; decision: HiringDecision }[],
): Row[] {
  const latest = new Map<string, HiringDecision>();
  for (const interview of interviews) {
    if (!latest.has(interview.candidateId)) latest.set(interview.candidateId, interview.decision);
  }
  return candidates.map((c) => ({ ...c, latestDecision: latest.get(c.id) ?? null }));
}

/** `initialShowArchived` sale de `?archived=1` (la paleta de comandos lo usa). */
export function CandidatesList({ initialShowArchived = false }: { initialShowArchived?: boolean }) {
  const t = useTranslations('candidates');
  const tl = useTranslations('jobs.levels');
  const { organization } = useSession();
  const dates = useDateFormat();
  const [showArchived, setShowArchived] = useState(initialShowArchived);
  const { state, reload } = useResource(
    `candidates:${organization.id}:${showArchived ? 'all' : 'active'}`,
    async (signal) => {
      const [candidates, interviews] = await Promise.all([
        hiringApi.listCandidates(organization.id, signal, { includeArchived: showArchived }),
        hiringApi.listInterviews(organization.id, signal),
      ]);
      return withLatestDecision(candidates, interviews);
    },
  );

  const toggleArchived = (next: boolean) => {
    setShowArchived(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set('archived', '1');
    else url.searchParams.delete('archived');
    window.history.replaceState(window.history.state, '', url);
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
      <Checkbox
        id="candidates-show-archived"
        label={t('showArchived')}
        detail={t('showArchivedDetail')}
        checked={showArchived}
        onChange={(event) => {
          toggleArchived(event.target.checked);
        }}
      />
      <LoadState resource={state} onRetry={reload} loadingLabel={t('loading')}>
        {(candidates) => (
          <div data-tour="candidates-table">
            <DataTable<Row>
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
          </div>
        )}
      </LoadState>
    </div>
  );
}
