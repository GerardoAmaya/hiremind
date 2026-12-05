'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { inboxStatusSchema, type Application, type InboxStatus, type Job } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  cn,
  ConfirmDialog,
  FitSignal,
  Icon,
  Notice,
  PageHeader,
  SelectField,
  SkeletonRows,
  StatusChip,
  Tag,
  type StatusChipTone,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { ListLoadMore } from '@/features/shell/list-load-more';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useCursorList } from '@/features/shell/use-cursor-list';
import { useResource } from '@/features/shell/use-resource';
import { careersApi } from '@/lib/api/careers';
import { isApiError } from '@/lib/api/errors';
import { hiringApi } from '@/lib/api/hiring';
import { safeDevLink } from '@/lib/hiring/status';
import { CareersLinkPanel } from './careers-link-panel';
import { notifyApplicationsChanged } from './use-new-applications';

const STATUS_TONE: Record<InboxStatus, StatusChipTone> = {
  NEW: 'candidate',
  REVIEWED: 'neutral',
  INVITED: 'amber',
  REJECTED: 'fail',
};

const uuidLike = /^[0-9a-f-]{36}$/i;

/** Filtros desde la URL (?jobId=&status=); un valor fuera de la lista blanca se ignora. */
export function parseInboxFilters(params: URLSearchParams): {
  jobId: string | null;
  status: InboxStatus | null;
} {
  const jobId = params.get('jobId');
  const status = inboxStatusSchema.safeParse(params.get('status'));
  return {
    jobId: jobId && uuidLike.test(jobId) ? jobId : null,
    status: status.success ? status.data : null,
  };
}

/** Solo http(s): los links los escribe el aspirante y se pintan como texto con enlace inerte. */
export function safeExternalLink(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Bandeja de aplicaciones de la página pública. Lista a la izquierda y detalle a la derecha (en
 * móvil, uno debajo del otro). Solo aparecen aplicaciones con el correo confirmado.
 */
export function ApplicationsInbox() {
  const t = useTranslations('applications');
  const { organization } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = parseInboxFilters(new URLSearchParams(params.toString()));
  const uid = useId();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Filtro de vacante: todas las vacantes (recorrido acotado de páginas, ver collectPages).
  const jobs = useResource(`jobs:all:${organization.id}`, (signal) =>
    hiringApi.listAllJobs(organization.id, signal),
  );
  // La clave lleva los filtros: si cambian, la lista vuelve a la primera página (sin cursor).
  const key = `applications:${organization.id}:${filters.jobId ?? ''}:${filters.status ?? ''}`;
  const list = useCursorList(key, (cursor, signal) =>
    careersApi.listApplications(
      organization.id,
      {
        ...(filters.jobId ? { jobId: filters.jobId } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        cursor,
      },
      signal,
    ),
  );

  const setFilter = (next: { jobId?: string | null; status?: InboxStatus | null }) => {
    const merged = { ...filters, ...next };
    const search = new URLSearchParams();
    if (merged.jobId) search.set('jobId', merged.jobId);
    if (merged.status) search.set('status', merged.status);
    const qs = search.toString();
    setSelectedId(null);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const jobOptions: Job[] = jobs.state.status === 'ready' ? jobs.state.data : [];
  const statusOptions: (InboxStatus | 'ALL')[] = ['ALL', ...inboxStatusSchema.options];

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={t('eyebrow')} title={t('title')} lede={t('lede')} />
      <CareersLinkPanel />

      <div className="flex flex-col gap-4 border-y border-border py-4 md:flex-row md:items-end md:justify-between">
        <SelectField
          id={`${uid}-job`}
          label={t('filterJob')}
          className="md:w-72"
          value={filters.jobId ?? ''}
          onChange={(event) => {
            setFilter({ jobId: event.target.value || null });
          }}
        >
          <option value="">{t('allJobs')}</option>
          {jobOptions.map((job) => (
            <option key={job.id} value={job.id}>
              {job.title}
            </option>
          ))}
        </SelectField>
        <div role="group" aria-label={t('filterStatus')} className="flex flex-wrap gap-1.5">
          {statusOptions.map((status) => {
            const pressed = (filters.status ?? 'ALL') === status;
            return (
              <button
                key={status}
                type="button"
                aria-pressed={pressed}
                onClick={() => {
                  setFilter({ status: status === 'ALL' ? null : status });
                }}
                className={cn(
                  'inline-flex h-9 items-center border px-3 text-sm transition-colors duration-150',
                  pressed
                    ? 'border-amber bg-amber/12 text-foreground'
                    : 'border-border text-text-2 hover:border-control hover:text-foreground',
                )}
              >
                {t(`status.${status}`)}
              </button>
            );
          })}
        </div>
      </div>

      <LoadState resource={list.resource} onRetry={list.reload} loadingLabel={t('loading')}>
        {(items) => {
          if (items.length === 0) {
            return (
              <div className="border border-dashed border-control px-6 py-14 text-center">
                <p className="font-condensed text-2xl font-medium">
                  {filters.jobId || filters.status ? t('emptyFilteredTitle') : t('emptyTitle')}
                </p>
                <p className="mx-auto mt-2 max-w-md text-text-2">{t('emptyBody')}</p>
              </div>
            );
          }
          const selected = items.find((item) => item.id === selectedId) ?? items[0];
          const update = (next: Application) => {
            list.update(next);
            notifyApplicationsChanged();
          };
          return (
            <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
              <div className="min-w-0">
                <ul
                  aria-label={t('listLabel')}
                  className="divide-y divide-border border border-border bg-panel"
                >
                  {items.map((item) => (
                    <li key={item.id}>
                      <ApplicationRow
                        application={item}
                        active={item.id === selected?.id}
                        onSelect={() => {
                          setSelectedId(item.id);
                        }}
                      />
                    </li>
                  ))}
                </ul>
                {list.loadingMore ? <SkeletonRows rows={2} className="border-b" /> : null}
                <ListLoadMore list={list} />
              </div>
              {selected ? (
                <ApplicationDetail key={selected.id} application={selected} onChange={update} />
              ) : null}
            </div>
          );
        }}
      </LoadState>
    </div>
  );
}

function ApplicationRow({
  application,
  active,
  onSelect,
}: {
  application: Application;
  active: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations('applications');
  const dates = useDateFormat();
  return (
    <button
      type="button"
      data-row-key={application.id}
      aria-current={active ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'relative flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors duration-150 hover:bg-panel-raised',
        active && 'bg-panel-raised',
      )}
    >
      <span
        aria-hidden
        className={cn('absolute inset-y-0 left-0 w-0.5', active ? 'bg-amber' : 'bg-transparent')}
      />
      <span className="flex items-center justify-between gap-3">
        <span
          className={cn('truncate', application.status === 'NEW' ? 'font-semibold' : 'font-medium')}
        >
          {application.name}
        </span>
        <StatusChip
          tone={STATUS_TONE[application.status]}
          label={t(`status.${application.status}`)}
        />
      </span>
      <span className="flex min-w-0 items-center gap-2 text-sm text-text-2">
        <span className="truncate">{application.jobTitle}</span>
        {application.candidateArchived ? (
          <span className="shrink-0 border border-border px-1.5 font-mono text-[0.6875rem] uppercase tracking-[0.12em] text-text-3">
            {t('archived')}
          </span>
        ) : null}
      </span>
      <span className="flex items-center justify-between gap-3">
        {application.fit ? (
          <FitBadge application={application} compact />
        ) : (
          <span className="font-mono text-xs text-text-3">{t('fitPending')}</span>
        )}
        <span className="font-mono text-xs text-text-3">{dates.date(application.confirmedAt)}</span>
      </span>
    </button>
  );
}

function FitBadge({
  application,
  compact = false,
}: {
  application: Application;
  compact?: boolean;
}) {
  const t = useTranslations('applications.fit');
  const fit = application.fit;
  if (!fit) return null;
  const matched = fit.matchedSkills.length;
  return (
    <FitSignal
      matched={matched}
      total={fit.stackSize}
      compact={compact}
      label={t('meter', { matched, total: fit.stackSize })}
      short={t('short', { matched, total: fit.stackSize })}
      seniority={t(`seniority.${fit.seniority}`)}
      seniorityTone={
        fit.seniority === 'match' ? 'pass' : fit.seniority === 'below' ? 'amber' : 'muted'
      }
    />
  );
}

function ApplicationDetail({
  application,
  onChange,
}: {
  application: Application;
  onChange: (next: Application) => void;
}) {
  const t = useTranslations('applications');
  const tl = useTranslations('jobs.levels');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const { organization } = useSession();
  const [busy, setBusy] = useState<'review' | 'invite' | 'reject' | 'restore' | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invited, setInvited] = useState<{ interviewId: string; devLink: string | null } | null>(
    null,
  );
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (invited) heading.current?.focus();
  }, [invited]);

  const act = async (kind: 'review' | 'invite' | 'reject' | 'restore') => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'restore') {
        // Restaurar e invitar: dos llamadas a los endpoints existentes (cada una auditada). Si la
        // invitación falla, el candidato ya quedó restaurado y la ficha lo refleja.
        if (application.candidateId === null) return;
        await hiringApi.restoreCandidate(organization.id, application.candidateId);
        onChange({ ...application, candidateArchived: false });
        setConfirmRestore(false);
        const result = await careersApi.invite(organization.id, application.id);
        setInvited({
          interviewId: result.interview.id,
          devLink: safeDevLink(result.interview.devOnlyMagicLink),
        });
        onChange(result.application);
      } else if (kind === 'invite') {
        const result = await careersApi.invite(organization.id, application.id);
        setInvited({
          interviewId: result.interview.id,
          devLink: safeDevLink(result.interview.devOnlyMagicLink),
        });
        onChange(result.application);
      } else if (kind === 'review') {
        onChange(await careersApi.review(organization.id, application.id));
      } else {
        onChange(await careersApi.reject(organization.id, application.id));
        setConfirmReject(false);
      }
    } catch (caught) {
      setError(apiErrorText(isApiError(caught) ? caught.code : 'internal'));
      setConfirmReject(false);
      setConfirmRestore(false);
    } finally {
      setBusy(null);
    }
  };

  const profile = application.profile;
  const open = application.status === 'NEW' || application.status === 'REVIEWED';
  const archived = application.candidateArchived && application.candidateId !== null;
  const matched = new Set(application.fit?.matchedSkills ?? []);

  return (
    <article
      aria-labelledby="application-title"
      className="min-w-0 space-y-6 border border-border bg-panel p-5 sm:p-6"
    >
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2
              id="application-title"
              ref={heading}
              tabIndex={-1}
              className="font-condensed text-3xl font-medium focus:outline-none"
            >
              {application.name}
            </h2>
            <p className="break-all font-mono text-xs text-text-3">{application.email}</p>
          </div>
          <span className="flex flex-wrap gap-2">
            {archived ? <StatusChip tone="neutral" label={t('archived')} /> : null}
            <StatusChip
              tone={STATUS_TONE[application.status]}
              label={t(`status.${application.status}`)}
            />
          </span>
        </div>
        <p className="text-sm text-text-2">
          {t('appliedTo', { job: application.jobTitle, date: dates.date(application.confirmedAt) })}
        </p>
        {application.fit ? <FitBadge application={application} /> : null}
      </header>

      {invited ? (
        <Notice tone="pass" role="status">
          <p>{t('invitedNotice')}</p>
          <Link
            href={`/app/interviews/${invited.interviewId}`}
            className="font-mono text-xs underline"
          >
            {t('openInterview')}
          </Link>
          {invited.devLink ? (
            <p className="mt-2 break-all font-mono text-xs text-text-3">{invited.devLink}</p>
          ) : null}
        </Notice>
      ) : null}
      {archived && open ? <Notice tone="info">{t('archivedNotice')}</Notice> : null}
      {error ? (
        <Notice tone="fail" role="alert">
          {error}
        </Notice>
      ) : null}

      <section aria-labelledby="application-profile" className="space-y-3">
        <h3 id="application-profile" className="label-mono text-text-3">
          {t('profileTitle')}
        </h3>
        {profile ? (
          <div className="space-y-3">
            <p className="font-medium">{profile.headline}</p>
            <p className="flex flex-wrap gap-2 text-sm text-text-2">
              <Tag tone="candidate">{tl(profile.seniority)}</Tag>
              <span>{t('years', { count: profile.yearsOfExperience })}</span>
            </p>
            <p className="max-w-[68ch] text-sm leading-relaxed text-text-2">{profile.summary}</p>
            {profile.skills.length > 0 ? (
              <ul aria-label={t('skills')} className="flex flex-wrap gap-1.5">
                {profile.skills.map((skill) => (
                  <li
                    key={skill}
                    className={cn(
                      'border px-2 py-0.5 font-mono text-xs',
                      matched.has(skill) ? 'border-pass/50 text-pass' : 'border-border text-text-2',
                    )}
                  >
                    {skill}
                    {matched.has(skill) ? <span className="sr-only"> {t('inStack')}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-text-3">
            {application.profileQueued
              ? t('profileQueued')
              : application.profileStatus === 'FAILED'
                ? t('profileFailed')
                : t('profilePending')}
          </p>
        )}
      </section>

      {application.motivation ? (
        <section aria-labelledby="application-motivation" className="space-y-2">
          <h3 id="application-motivation" className="label-mono text-text-3">
            {t('motivation')}
          </h3>
          <p className="max-w-[68ch] whitespace-pre-line text-sm leading-relaxed text-text-2">
            {application.motivation}
          </p>
        </section>
      ) : null}

      {application.links.length > 0 ? (
        <section aria-labelledby="application-links" className="space-y-2">
          <h3 id="application-links" className="label-mono text-text-3">
            {t('links')}
          </h3>
          <ul className="space-y-1">
            {application.links.map((link) => {
              const href = safeExternalLink(link);
              return (
                <li key={link} className="break-all font-mono text-xs">
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-candidate underline underline-offset-4"
                    >
                      {link}
                    </a>
                  ) : (
                    <span className="text-text-2">{link}</span>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-text-3">{t('linksNote')}</p>
        </section>
      ) : null}

      <footer className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
        {open ? (
          <>
            {archived ? (
              <Button
                disabled={busy !== null}
                onClick={() => {
                  setConfirmRestore(true);
                }}
              >
                <Icon name="userCheck" />
                {t('restoreAndInvite')}
              </Button>
            ) : (
              <Button
                loading={busy === 'invite'}
                disabled={busy !== null}
                onClick={() => void act('invite')}
              >
                <Icon name="userCheck" />
                {t('invite')}
              </Button>
            )}
            {application.status === 'NEW' ? (
              <Button
                variant="outline"
                loading={busy === 'review'}
                disabled={busy !== null}
                onClick={() => void act('review')}
              >
                <Icon name="check" />
                {t('markReviewed')}
              </Button>
            ) : null}
            <Button
              variant="danger"
              disabled={busy !== null}
              onClick={() => {
                setConfirmReject(true);
              }}
            >
              <Icon name="userX" />
              {t('reject')}
            </Button>
          </>
        ) : application.status === 'INVITED' && application.interviewId ? (
          // Ya hay entrevista: avanzar o descartar se decide ahí (decisiones por entrevista, #63).
          <>
            <Link
              href={`/app/interviews/${application.interviewId}`}
              className={buttonVariants({ variant: 'outline' })}
            >
              {t('openInterview')}
            </Link>
            <p className="basis-full text-xs text-text-3">{t('decideOnInterview')}</p>
          </>
        ) : null}
        {application.candidateId ? (
          <Link
            href={`/app/candidates/${application.candidateId}`}
            className="text-sm text-text-2 underline underline-offset-4 hover:text-foreground"
          >
            {application.hasCv ? t('openCandidateCv') : t('openCandidate')}
          </Link>
        ) : null}
      </footer>

      <ConfirmDialog
        open={confirmReject}
        title={t('rejectTitle', { name: application.name })}
        confirmLabel={t('reject')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={busy === 'reject'}
        onConfirm={() => void act('reject')}
        onCancel={() => {
          setConfirmReject(false);
        }}
      >
        {t('rejectBody')}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmRestore}
        title={t('restoreTitle', { name: application.name })}
        confirmLabel={t('restoreAndInvite')}
        cancelLabel={t('cancel')}
        busy={busy === 'restore'}
        onConfirm={() => void act('restore')}
        onCancel={() => {
          setConfirmRestore(false);
        }}
      >
        {t('restoreBody')}
      </ConfirmDialog>
    </article>
  );
}
