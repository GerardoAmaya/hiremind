'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { interviewInputSchema, type Candidate, type Interview, type Job } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  Combobox,
  HudFrame,
  MonoLabel,
  Notice,
  PageHeader,
  StatusChip,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { profileTone } from '@/lib/hiring/status';
import { DevLink } from './dev-link-notice';

/** Invitar a un candidato a una vacante abierta: crea la entrevista y envía el magic link. */
export function InviteInterview({
  initialJobId,
  initialCandidateId,
}: {
  initialJobId?: string | undefined;
  initialCandidateId?: string | undefined;
}) {
  const t = useTranslations('inviteInterview');
  const { organization } = useSession();
  const { state, reload } = useResource(`invite-options:${organization.id}`, async (signal) => {
    // Selectores: todas las vacantes abiertas y los candidatos activos (recorrido acotado de páginas).
    const [jobs, candidates] = await Promise.all([
      hiringApi.listAllJobs(organization.id, signal, { status: 'OPEN' }),
      hiringApi.listAllCandidates(organization.id, signal),
    ]);
    return { jobs, candidates };
  });

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Link
            href="/app/interviews"
            className="font-mono text-xs uppercase tracking-[0.12em] text-text-2 hover:text-foreground"
          >
            ← {t('back')}
          </Link>
        }
      />
      <LoadState resource={state} onRetry={reload} loadingLabel={t('loading')}>
        {({ jobs, candidates }) => (
          <InviteForm
            jobs={jobs}
            candidates={candidates}
            initialJobId={jobs.some((j) => j.id === initialJobId) ? initialJobId : undefined}
            initialCandidateId={
              candidates.some((c) => c.id === initialCandidateId) ? initialCandidateId : undefined
            }
          />
        )}
      </LoadState>
    </div>
  );
}

function InviteForm({
  jobs,
  candidates,
  initialJobId,
  initialCandidateId,
}: {
  jobs: Job[];
  candidates: Candidate[];
  initialJobId: string | undefined;
  initialCandidateId: string | undefined;
}) {
  const t = useTranslations('inviteInterview');
  const tc = useTranslations('candidates');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const { organization } = useSession();
  const tl = useTranslations('jobs.levels');
  const [jobId, setJobId] = useState(initialJobId ?? '');
  const [candidateId, setCandidateId] = useState(initialCandidateId ?? '');
  const [errors, setErrors] = useState<{ jobId?: boolean; candidateId?: boolean }>({});
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<ApiErrorCode | null>(null);
  const [created, setCreated] = useState<Interview | null>(null);

  if (jobs.length === 0 || candidates.length === 0) {
    return (
      <div className="space-y-4">
        {jobs.length === 0 ? (
          <Notice tone="warn">
            {t('noOpenJobs')}{' '}
            <Link href="/app/jobs" className="underline">
              {t('toJobs')}
            </Link>
          </Notice>
        ) : null}
        {candidates.length === 0 ? (
          <Notice tone="warn">
            {t('noCandidates')}{' '}
            <Link href="/app/candidates/new" className="underline">
              {t('toUpload')}
            </Link>
          </Notice>
        ) : null}
      </div>
    );
  }

  if (created) {
    return (
      <HudFrame className="max-w-2xl space-y-5 p-6 sm:p-8">
        <MonoLabel className="block text-pass">✓ {t('sentLabel')}</MonoLabel>
        <p className="font-condensed text-3xl font-semibold">
          {t('sentTitle', { name: created.candidateName })}
        </p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 border border-border bg-inset p-4 font-mono text-xs text-inset-foreground">
          <dt className="label-mono text-text-3">{t('job')}</dt>
          <dd className="truncate">{created.jobTitle}</dd>
          <dt className="label-mono text-text-3">{t('candidate')}</dt>
          <dd className="truncate text-candidate">{created.candidateName}</dd>
          <dt className="label-mono text-text-3">{t('expires')}</dt>
          <dd>{dates.dateTime(created.linkExpiresAt)}</dd>
        </dl>
        <Notice tone="pass">
          {t('sentBody')}
          <DevLink raw={created.devOnlyMagicLink} />
        </Notice>
        <div className="flex flex-wrap gap-3">
          <Link href="/app/interviews" className={buttonVariants()}>
            {t('toBoard')}
          </Link>
          <Button
            variant="outline"
            onClick={() => {
              setCreated(null);
              setCandidateId('');
            }}
          >
            {t('another')}
          </Button>
        </div>
      </HudFrame>
    );
  }

  const candidate = candidates.find((c) => c.id === candidateId);
  const job = jobs.find((j) => j.id === jobId);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = interviewInputSchema.safeParse({ jobId, candidateId });
    if (!parsed.success) {
      const next = { jobId: !jobId, candidateId: !candidateId };
      setErrors(next);
      document.getElementById(next.jobId ? 'invite-job' : 'invite-candidate')?.focus();
      return;
    }
    setSubmitting(true);
    setApiError(null);
    try {
      setCreated(await hiringApi.createInterview(organization.id, parsed.data));
    } catch (error) {
      setApiError(isApiError(error) ? error.code : 'internal');
      requestAnimationFrame(() => document.getElementById('invite-error')?.focus());
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <HudFrame className="p-6 sm:p-8">
        <form noValidate onSubmit={(e) => void onSubmit(e)} className="space-y-6">
          {apiError ? (
            <Notice id="invite-error" tone="fail">
              {apiError === 'conflict' ? t('conflict') : apiErrorText(apiError)}
            </Notice>
          ) : null}
          <Combobox
            id="invite-job"
            label={t('job')}
            placeholder={t('pickJob')}
            emptyText={t('noMatch')}
            currentLabel={t('chosen')}
            showSelected
            error={errors.jobId ? t('pickJob') : undefined}
            value={jobId === '' ? null : jobId}
            options={jobs.map((j) => ({
              value: j.id,
              label: j.title,
              detail: `${tl(j.level)} · ${j.language.toUpperCase()}`,
            }))}
            onSelect={(value) => {
              setJobId(value);
              setErrors((e) => ({ ...e, jobId: false }));
            }}
          />
          <Combobox
            id="invite-candidate"
            label={t('candidate')}
            placeholder={t('pickCandidate')}
            emptyText={t('noMatch')}
            currentLabel={t('chosen')}
            showSelected
            error={errors.candidateId ? t('pickCandidate') : undefined}
            value={candidateId === '' ? null : candidateId}
            options={candidates.map((c) => ({ value: c.id, label: c.name, detail: c.email }))}
            onSelect={(value) => {
              setCandidateId(value);
              setErrors((e) => ({ ...e, candidateId: false }));
            }}
          />
          <Button type="submit" size="lg" loading={submitting}>
            {submitting ? t('submitting') : t('submit')}
          </Button>
        </form>
      </HudFrame>

      {/* Vista previa de lo que se va a enviar */}
      <aside aria-label={t('previewLabel')} className="space-y-4 border border-border bg-panel p-5">
        <MonoLabel className="block">{t('previewLabel')}</MonoLabel>
        <div className="space-y-1">
          <p className="label-mono text-text-3">{t('job')}</p>
          <p className="font-condensed text-xl">{job ? job.title : '—'}</p>
          {job ? (
            <p className="font-mono text-xs text-text-3">
              {job.template} · {job.challengeMinutes}′ · {job.stack.slice(0, 4).join(', ')}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <p className="label-mono text-text-3">{t('candidate')}</p>
          <p className="font-condensed text-xl">{candidate ? candidate.name : '—'}</p>
          {candidate ? (
            <StatusChip
              tone={profileTone(candidate.profileStatus)}
              label={tc(`profileStatus.${candidate.profileStatus}`)}
            />
          ) : null}
        </div>
        <p className="border-t border-border pt-4 text-xs text-text-3">{t('previewNote')}</p>
      </aside>
    </div>
  );
}
