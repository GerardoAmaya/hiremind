'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import { TECHNICAL_TARGET_MINUTES, type Job, type Persona } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  HudFrame,
  MonoLabel,
  Notice,
  PageHeader,
  SegmentedControl,
  Skeleton,
  StatusChip,
  Tag,
  WeightDistribution,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { ApiError, isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { jobTone } from '@/lib/hiring/status';
import { ROUND_KEYS } from '@/lib/hiring/weights';
import { JobComparisonPanel } from '@/features/report/job-comparison';
import { JobPostingPanel } from './job-posting-panel';
import { JobBehavioralQuestions } from './job-behavioral-questions';
import { JobTechnicalQuestions } from './job-technical-questions';
import { JobPublishPanel } from '@/features/careers/job-publish-panel';

// El panel del reto (terminal en vivo, HUs, contrato) se carga aparte: no pesa en la ficha.
const JobChallengePanel = dynamic(
  () => import('@/features/challenge/job-challenge-panel').then((m) => m.JobChallengePanel),
  { loading: () => <Skeleton className="h-40" /> },
);

const TONES = {
  behavioral: 'candidate',
  tests: 'amber',
  review: 'text',
  defense: 'muted',
} as const;

export function JobDetail({ jobId }: { jobId: string }) {
  const t = useTranslations('jobDetail');
  const { organization } = useSession();
  // Id con forma inválida: 404 sin llamar a la API.
  const validId = z.uuid().safeParse(jobId).success;
  const { state, reload, replace } = useResource(
    `job:${organization.id}:${jobId}`,
    async (signal) => {
      if (!validId) throw new ApiError('not_found', 404, 'Invalid id');
      const [job, personas] = await Promise.all([
        hiringApi.getJob(organization.id, jobId, signal),
        hiringApi.listPersonas(organization.id, signal),
      ]);
      return { job, personas };
    },
  );

  if (state.status === 'error' && state.code === 'not_found') return <JobNotFound />;

  return (
    <LoadState
      resource={state}
      onRetry={reload}
      loadingLabel={t('loading')}
      skeleton={
        <div className="space-y-6">
          <Skeleton className="h-16 w-2/3" />
          <Skeleton className="h-48" />
        </div>
      }
    >
      {(data) => (
        <Detail
          job={data.job}
          personas={data.personas}
          onUpdated={(job) => {
            replace({ job, personas: data.personas });
          }}
        />
      )}
    </LoadState>
  );
}

function JobNotFound() {
  const t = useTranslations('jobDetail');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={t('eyebrow')} title={t('notFound')} />
      <Link href="/app/jobs" className={buttonVariants({ variant: 'outline' })}>
        ← {t('back')}
      </Link>
    </div>
  );
}

function Detail({
  job,
  personas,
  onUpdated,
}: {
  job: Job;
  personas: Persona[];
  onUpdated: (job: Job) => void;
}) {
  const t = useTranslations('jobDetail');
  const tj = useTranslations('jobs');
  const tw = useTranslations('jobWizard.weights');
  const tc = useTranslations('common');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const { organization } = useSession();
  const [status, setStatus] = useState<Job['status']>(job.status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [saved, setSaved] = useState(false);

  const personaName = (id: string) =>
    personas.find((p) => p.id === id)?.name ?? t('unknownPersona');

  const saveStatus = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await hiringApi.updateJob(organization.id, job.id, { status });
      onUpdated(updated);
      setSaved(true);
    } catch (e) {
      setError(isApiError(e) ? e.code : 'internal');
    } finally {
      setSaving(false);
    }
  };

  // Modo TECHNICAL_INTERVIEW: sin reto ni defensa; pesos conductual + entrevista técnica.
  const technical = job.evaluationMode === 'TECHNICAL_INTERVIEW';
  const weightParts = technical
    ? (['behavioral', 'technical'] as const).map((key) => ({
        key,
        label: t(`technicalParts.${key}`),
        value: job.technicalInterviewWeights[key],
        tone: key === 'behavioral' ? ('candidate' as const) : ('amber' as const),
      }))
    : ROUND_KEYS.map((key) => ({
        key,
        label: tw(`rounds.${key}`),
        value: job.weights[key],
        tone: TONES[key],
      }));
  const summary = weightParts.map((p) => `${p.label} ${p.value} %`).join(', ');

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={job.title}
        lede={
          <span className="flex flex-wrap items-center gap-3">
            <StatusChip tone={jobTone(job.status)} label={tj(`statuses.${job.status}`)} />
            <span className="font-mono text-xs text-text-3">
              {t('updated', { date: dates.dateTime(job.updatedAt) })}
            </span>
          </span>
        }
        actions={
          <>
            <Link href="/app/jobs" className={buttonVariants({ variant: 'ghost' })}>
              ← {t('back')}
            </Link>
            {job.status === 'OPEN' ? (
              <Link
                href={`/app/interviews/new?jobId=${encodeURIComponent(job.id)}`}
                className={buttonVariants()}
              >
                {t('invite')}
              </Link>
            ) : null}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-8">
          <section aria-labelledby="job-spec" className="space-y-4">
            <h2 id="job-spec" className="label-mono text-text-3">
              {t('spec')}
            </h2>
            <dl className="grid grid-cols-2 border border-border bg-panel sm:grid-cols-3 xl:grid-cols-6">
              <Readout label={t('category')}>{tj(`categories.${job.category}`)}</Readout>
              <Readout label={t('level')}>{tj(`levels.${job.level}`)}</Readout>
              <Readout label={t('language')}>{tc(`languages.${job.language}`)}</Readout>
              {technical ? (
                <>
                  <Readout label={t('mode')}>{t('modes.TECHNICAL_INTERVIEW')}</Readout>
                  <Readout label={t('interviewQuestions')}>
                    {t('interviewQuestionsValue', { n: job.technicalInterviewQuestions.length })}
                  </Readout>
                  <Readout label={t('interviewMinutes')}>
                    {t('minutesValue', { n: TECHNICAL_TARGET_MINUTES })}
                  </Readout>
                </>
              ) : (
                <>
                  <Readout label={t('template')}>{tj(`templates.${job.template}`)}</Readout>
                  <Readout label={t('minutes')}>
                    {t('minutesValue', { n: job.challengeMinutes })}
                  </Readout>
                  <Readout label={t('technicalQuestions')}>
                    {t('technicalQuestionsValue', { n: job.technicalQuestions })}
                  </Readout>
                </>
              )}
            </dl>
            <ul aria-label={t('stack')} className="flex flex-wrap gap-1.5">
              {job.stack.map((item) => (
                <li key={item}>
                  <Tag tone="candidate">{item}</Tag>
                </li>
              ))}
            </ul>
            <p className="whitespace-pre-wrap leading-7 text-text-2">{job.description}</p>
            {technical ? null : (
              <p className="font-mono text-xs text-text-3">
                {job.aiAllowed ? `✓ ${t('aiAllowed')}` : `✗ ${t('aiNotAllowed')}`}
              </p>
            )}
          </section>

          <JobPostingPanel orgId={organization.id} job={job} onUpdated={onUpdated} />

          <section aria-labelledby="job-weights" className="space-y-3">
            <h2 id="job-weights" className="label-mono text-text-3">
              {t('weights')}
            </h2>
            <WeightDistribution
              label={tw('barLabel', { summary, total: 100 })}
              parts={weightParts}
            />
            <dl
              className={
                technical
                  ? 'grid grid-cols-2 gap-px border border-border bg-border'
                  : 'grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-4'
              }
            >
              {weightParts.map((part) => (
                <div key={part.key} className="bg-panel px-4 py-3">
                  <dt className="label-mono text-text-3">{part.label}</dt>
                  <dd className="font-condensed text-2xl font-semibold tabular-nums">
                    {part.value}%
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {technical ? (
            <JobTechnicalQuestions orgId={organization.id} job={job} onUpdated={onUpdated} />
          ) : (
            <JobBehavioralQuestions orgId={organization.id} job={job} onUpdated={onUpdated} />
          )}
        </div>

        <aside className="space-y-6">
          <HudFrame className="space-y-4 p-5">
            <MonoLabel className="block">{t('statusTitle')}</MonoLabel>
            <SegmentedControl
              name="job-status"
              legend={t('statusLegend')}
              hideLegend
              orientation="vertical"
              value={status}
              onChange={(value) => {
                setStatus(value);
                setSaved(false);
              }}
              options={(['DRAFT', 'OPEN', 'CLOSED'] as const).map((value) => ({
                value,
                label: tj(`statuses.${value}`),
              }))}
            />
            <p className="text-xs text-text-3">{t(`statusHelp.${status}`)}</p>
            <Button
              className="w-full"
              onClick={() => void saveStatus()}
              loading={saving}
              disabled={status === job.status}
            >
              {saving ? t('saving') : t('saveStatus')}
            </Button>
            <div aria-live="polite">
              {error ? <Notice tone="fail">{apiErrorText(error)}</Notice> : null}
              {saved ? <Notice tone="pass">{t('saved')}</Notice> : null}
            </div>
          </HudFrame>

          <JobPublishPanel job={job} onUpdated={onUpdated} />

          <section aria-labelledby="job-interviewers" className="border border-border bg-panel">
            <h2
              id="job-interviewers"
              className="label-mono border-b border-border px-5 py-3 text-text-3"
            >
              {t('interviewers')}
            </h2>
            <ul className="divide-y divide-border">
              <PersonaRow label={t('behavioral')} name={personaName(job.behavioralPersonaId)} />
              <PersonaRow
                label={technical ? t('technicalInterviewer') : t('defense')}
                name={personaName(job.defensePersonaId)}
              />
            </ul>
          </section>
        </aside>
      </div>

      <JobComparisonPanel orgId={organization.id} jobId={job.id} />

      {technical ? (
        // Modo TECHNICAL_INTERVIEW: sin reto de código; la API también lo rechaza (409).
        <section
          aria-labelledby="job-no-challenge"
          className="space-y-2 border border-dashed border-border px-5 py-4"
        >
          <h2 id="job-no-challenge" className="label-mono text-text-3">
            {t('noChallenge.title')}
          </h2>
          <p className="max-w-prose text-sm leading-6 text-text-2">{t('noChallenge.body')}</p>
        </section>
      ) : (
        <JobChallengePanel orgId={organization.id} jobId={job.id} template={job.template} />
      )}
    </div>
  );
}

function Readout({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1 border-b border-r border-border px-4 py-3 last:border-r-0 sm:border-b-0">
      <dt className="label-mono text-text-3">{label}</dt>
      <dd className="font-condensed text-xl font-medium">{children}</dd>
    </div>
  );
}

function PersonaRow({ label, name }: { label: string; name: string }) {
  return (
    <li className="flex items-center gap-4 px-5 py-3">
      <span
        aria-hidden
        className="flex size-9 items-center justify-center border border-border font-condensed text-lg text-text-2"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0">
        <p className="label-mono text-text-3">{label}</p>
        <p className="truncate">{name}</p>
      </div>
    </li>
  );
}
