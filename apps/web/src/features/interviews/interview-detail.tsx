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
import { DEFENSE_ANCHOR, DefenseSection } from '@/features/defense/defense-section';
import { GRADE_ANCHOR, GradeSection } from '@/features/grading/grade-section';
import { EvidenceNavProvider } from '@/features/report/evidence-nav';
import { ReportSection } from '@/features/report/report-section';
import { TECHNICAL_ANCHOR, TechnicalSection } from '@/features/technical/technical-section';
import { REPORT_ANCHOR } from '@/lib/report/report';
import { BEHAVIORAL_ANCHOR, BehavioralSection } from './behavioral-section';

/**
 * Detalle de una entrevista para la empresa: la cabecera sale de GET /interviews/:id (mismo
 * aislamiento por organización; otra empresa recibe 404); la ronda conductual, la calificación
 * del reto y la defensa piden cada una su endpoint.
 */
export function InterviewDetail({ interviewId }: { interviewId: string }) {
  const t = useTranslations('interviewDetail');
  const ts = useTranslations('interviews.statuses');
  const dates = useDateFormat();
  const { organization } = useSession();
  const { state, reload } = useResource(`interview:${organization.id}:${interviewId}`, (signal) =>
    hiringApi.getInterview(organization.id, interviewId, signal),
  );

  if (state.status === 'error' && state.code === 'not_found') {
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
      {(interview) => {
        // Modo TECHNICAL_INTERVIEW: entrevista técnica por voz en lugar de calificación y defensa.
        const technical = interview.job.evaluationMode === 'TECHNICAL_INTERVIEW';
        const sections = technical
          ? [
              { href: `#${REPORT_ANCHOR}`, label: t('sectionReport'), n: '00' },
              { href: `#${BEHAVIORAL_ANCHOR}`, label: t('sectionBehavioral'), n: '01' },
              { href: `#${TECHNICAL_ANCHOR}`, label: t('sectionTechnical'), n: '02' },
            ]
          : [
              { href: `#${REPORT_ANCHOR}`, label: t('sectionReport'), n: '00' },
              { href: `#${BEHAVIORAL_ANCHOR}`, label: t('sectionBehavioral'), n: '01' },
              { href: `#${GRADE_ANCHOR}`, label: t('sectionGrade'), n: '02' },
              { href: `#${DEFENSE_ANCHOR}`, label: t('sectionDefense'), n: '03' },
            ];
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
            <nav
              aria-label={t('sections')}
              data-tour="interview-sections"
              className="-mt-4 flex flex-wrap gap-x-1 border-b border-border font-mono text-xs uppercase tracking-[0.12em]"
            >
              {sections.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="flex h-10 items-center gap-2 px-3 text-text-2 transition-colors duration-150 hover:text-amber-text"
                >
                  <span aria-hidden className="text-text-3">
                    {item.n}
                  </span>
                  {item.label}
                </a>
              ))}
            </nav>
            {/* El informe publica a qué evidencia ir; cada sección la resuelve. */}
            <EvidenceNavProvider>
              <ReportSection
                orgId={organization.id}
                interviewId={interview.id}
                technical={technical}
              />
              <BehavioralSection
                interviewId={interview.id}
                candidateName={interview.candidateName}
              />
              {technical ? (
                <TechnicalSection
                  interviewId={interview.id}
                  candidateName={interview.candidateName}
                />
              ) : (
                <>
                  <GradeSection orgId={organization.id} interviewId={interview.id} />
                  <DefenseSection
                    interviewId={interview.id}
                    candidateName={interview.candidateName}
                  />
                </>
              )}
            </EvidenceNavProvider>
          </div>
        );
      }}
    </LoadState>
  );
}
