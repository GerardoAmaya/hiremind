'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Notice, PageHeader, Skeleton, StatusChip } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { interviewTone, isLiveStatus } from '@/lib/hiring/status';
import { BehavioralSection } from './behavioral-section';

/**
 * Detalle de una entrevista para la empresa. El contrato de F2 no tiene GET por id, así que la
 * cabecera sale de la lista (mismo aislamiento por organización); la ronda conductual tiene su
 * propio endpoint.
 */
export function InterviewDetail({ interviewId }: { interviewId: string }) {
  const t = useTranslations('interviewDetail');
  const ts = useTranslations('interviews.statuses');
  const dates = useDateFormat();
  const { organization } = useSession();
  const { state, reload } = useResource(`interviews:${organization.id}`, (signal) =>
    hiringApi.listInterviews(organization.id, signal),
  );

  return (
    <LoadState
      resource={state}
      onRetry={reload}
      loadingLabel={t('loading')}
      skeleton={
        <div className="space-y-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-96" />
        </div>
      }
    >
      {(items) => {
        const interview = items.find((i) => i.id === interviewId);
        if (!interview) {
          return (
            <div className="space-y-4">
              <Notice tone="fail">{t('notFound')}</Notice>
              <Link href="/app/interviews" className="font-mono text-xs text-amber-text underline">
                {t('back')}
              </Link>
            </div>
          );
        }
        return (
          <div className="space-y-10">
            <PageHeader
              eyebrow={t('eyebrow')}
              title={interview.candidateName}
              lede={
                <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Link href={`/app/jobs/${interview.jobId}`} className="hover:text-amber-text">
                    {interview.jobTitle}
                  </Link>
                  <span className="font-mono text-xs text-text-3">
                    {t('created', { at: dates.date(interview.createdAt) })}
                  </span>
                </span>
              }
              actions={
                <>
                  <StatusChip
                    tone={interviewTone(interview.status)}
                    label={ts(interview.status)}
                    live={isLiveStatus(interview.status)}
                  />
                  <Link
                    href={`/app/candidates/${interview.candidateId}`}
                    className="font-mono text-xs uppercase tracking-[0.12em] text-text-2 hover:text-amber-text"
                  >
                    {t('candidateProfile')}
                  </Link>
                </>
              }
            />
            <BehavioralSection interviewId={interview.id} candidateName={interview.candidateName} />
          </div>
        );
      }}
    </LoadState>
  );
}
