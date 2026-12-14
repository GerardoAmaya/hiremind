'use client';

import { motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { Candidate, CandidateProfile, SignedUrl } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  ConfirmDialog,
  HudFrame,
  MonoLabel,
  Notice,
  PageHeader,
  SegmentedMeter,
  Skeleton,
  SkeletonRows,
  StatusChip,
  Tag,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { DecisionChip } from '@/features/interviews/decision-controls';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { ListLoadMore } from '@/features/shell/list-load-more';
import { useCursorList } from '@/features/shell/use-cursor-list';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { ApiError, isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { backoffDelays } from '@/lib/hiring/backoff';
import { linkLabel, safeExternalLink } from '@/lib/hiring/links';
import { interviewTone, profileTone } from '@/lib/hiring/status';

const POLL_DELAYS = backoffDelays();

export function CandidateDetail({ candidateId }: { candidateId: string }) {
  const t = useTranslations('candidateDetail');
  const { organization } = useSession();
  const validId = z.uuid().safeParse(candidateId).success;
  const { state, reload, replace } = useResource(
    `candidate:${organization.id}:${candidateId}`,
    (signal) => {
      // Id con forma inválida: 404 sin llamar a la API.
      if (!validId) return Promise.reject(new ApiError('not_found', 404, 'Invalid id'));
      return hiringApi.getCandidate(organization.id, candidateId, signal);
    },
  );

  if (state.status === 'error' && state.code === 'not_found') {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('notFound')} />
        <Link href="/app/candidates" className={buttonVariants({ variant: 'outline' })}>
          ← {t('back')}
        </Link>
      </div>
    );
  }

  return (
    <LoadState
      resource={state}
      onRetry={reload}
      loadingLabel={t('loading')}
      skeleton={<ProfileSkeleton />}
    >
      {(candidate) => <Detail candidate={candidate} onRefresh={replace} />}
    </LoadState>
  );
}

function Detail({
  candidate,
  onRefresh,
}: {
  candidate: Candidate;
  onRefresh: (candidate: Candidate) => void;
}) {
  const t = useTranslations('candidateDetail');
  const tc = useTranslations('candidates');
  const dates = useDateFormat();
  const { organization } = useSession();
  const apiErrorText = useApiErrorText();
  const [pollRound, setPollRound] = useState(0);
  const gaveUp = pollRound >= POLL_DELAYS.length;
  const archived = candidate.archivedAt !== null;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [archiveOutcome, setArchiveOutcome] = useState<
    { kind: 'ok'; archived: boolean } | { kind: 'error'; code: ApiErrorCode } | null
  >(null);

  const toggleArchive = async () => {
    setBusy(true);
    try {
      const next = archived
        ? await hiringApi.restoreCandidate(organization.id, candidate.id)
        : await hiringApi.archiveCandidate(organization.id, candidate.id);
      onRefresh(next);
      setArchiveOutcome({ kind: 'ok', archived: next.archivedAt !== null });
    } catch (error) {
      setArchiveOutcome({ kind: 'error', code: isApiError(error) ? error.code : 'internal' });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  // Sondeo con retroceso mientras la IA extrae el perfil; se detiene al agotar el presupuesto.
  useEffect(() => {
    const delay = POLL_DELAYS[pollRound];
    if (candidate.profileStatus !== 'PENDING' || delay === undefined) return;
    const controller = new AbortController();
    const id = window.setTimeout(() => {
      hiringApi
        .getCandidate(organization.id, candidate.id, controller.signal)
        .then((next) => {
          onRefresh(next);
          setPollRound((n) => n + 1);
        })
        .catch(() => {
          // Un fallo puntual no corta el sondeo: se reintenta con la siguiente espera.
          if (!controller.signal.aborted) setPollRound((n) => n + 1);
        });
    }, delay);
    return () => {
      window.clearTimeout(id);
      controller.abort();
    };
  }, [candidate.profileStatus, candidate.id, organization.id, pollRound, onRefresh]);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={candidate.name}
        lede={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-sm text-candidate">{candidate.email}</span>
            <StatusChip
              tone={profileTone(candidate.profileStatus)}
              label={tc(`profileStatus.${candidate.profileStatus}`)}
              live={candidate.profileStatus === 'PENDING' && !gaveUp}
            />
            {archived ? <StatusChip tone="neutral" label={tc('archived')} /> : null}
          </span>
        }
        actions={
          <>
            <Link href="/app/candidates" className={buttonVariants({ variant: 'ghost' })}>
              ← {t('back')}
            </Link>
            <Button
              variant={archived ? 'outline' : 'ghost'}
              onClick={() => {
                setArchiveOutcome(null);
                setConfirming(true);
              }}
            >
              {archived ? t('restore') : t('archive')}
            </Button>
            {archived ? null : (
              <Link
                href={`/app/interviews/new?candidateId=${encodeURIComponent(candidate.id)}`}
                className={buttonVariants()}
              >
                {t('invite')}
              </Link>
            )}
          </>
        }
      />

      <div aria-live="polite" className="-mt-4 space-y-3 empty:hidden">
        {archiveOutcome?.kind === 'error' ? (
          <Notice tone="fail">{apiErrorText(archiveOutcome.code)}</Notice>
        ) : archiveOutcome?.kind === 'ok' && !archiveOutcome.archived ? (
          <Notice tone="pass">{t('restored', { name: candidate.name })}</Notice>
        ) : null}
        {archived ? (
          <Notice tone="info">
            {t('archivedNotice', { at: dates.date(candidate.archivedAt ?? candidate.createdAt) })}
          </Notice>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirming}
        busy={busy}
        title={
          archived
            ? t('restoreTitle', { name: candidate.name })
            : t('archiveTitle', { name: candidate.name })
        }
        confirmLabel={archived ? t('restoreConfirm') : t('archiveConfirm')}
        cancelLabel={t('confirmBack')}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => void toggleArchive()}
      >
        {archived ? t('restoreBody') : t('archiveBody')}
      </ConfirmDialog>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div aria-live="polite">
          {candidate.profileStatus === 'READY' && candidate.profile ? (
            <Profile profile={candidate.profile} />
          ) : candidate.profileStatus === 'NONE' ? (
            <Notice tone="info" label={t('noProfileTag')}>
              <p className="font-medium">{t('noProfileTitle')}</p>
              <p className="mt-1 text-text-2">{t('noProfileBody')}</p>
            </Notice>
          ) : candidate.profileStatus === 'FAILED' ? (
            <Notice tone="fail" label={t('failedTag')}>
              <p className="font-medium">{t('failedTitle')}</p>
              <p className="mt-1 text-text-2">{t('failedBody')}</p>
            </Notice>
          ) : gaveUp ? (
            <div className="space-y-4">
              <Notice tone="warn">{t('slow')}</Notice>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPollRound(0);
                }}
              >
                {t('checkAgain')}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <p role="status" className="label-mono text-amber-text">
                {t('extracting')}
              </p>
              <ProfileSkeleton />
            </div>
          )}
        </div>

        <aside className="space-y-6">
          <CandidateInterviews candidateId={candidate.id} />
          <CvPanel candidate={candidate} />
          <CandidateLinks links={candidate.links} />
          <dl className="border border-border bg-panel">
            <div className="flex items-center justify-between gap-3 px-5 py-3">
              <dt className="label-mono text-text-3">{t('added')}</dt>
              <dd className="font-mono text-xs">{dates.date(candidate.createdAt)}</dd>
            </div>
          </dl>
        </aside>
      </div>
    </div>
  );
}

function Profile({ profile }: { profile: CandidateProfile }) {
  const t = useTranslations('candidateDetail');
  const tl = useTranslations('jobs.levels');
  const reduce = useReducedMotion() ?? false;
  const rise = (i: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 8 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.35, delay: i * 0.06, ease: [0.22, 1, 0.36, 1] as const },
        };
  const seniorityIndex = ['JUNIOR', 'MID', 'SENIOR'].indexOf(profile.seniority);

  return (
    <div className="space-y-8">
      <motion.div {...rise(0)}>
        <HudFrame className="space-y-5 p-6">
          <MonoLabel className="block text-amber-text">{t('profileLabel')}</MonoLabel>
          <p className="text-balance font-condensed text-2xl font-medium leading-snug">
            {profile.headline}
          </p>
          <dl className="grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-3">
            <div className="space-y-2 bg-panel px-4 py-3">
              <dt className="label-mono text-text-3">{t('seniority')}</dt>
              <dd className="space-y-2">
                <span className="font-condensed text-2xl font-semibold">
                  {tl(profile.seniority)}
                </span>
                <SegmentedMeter
                  value={(seniorityIndex + 1) / 3}
                  segments={3}
                  tone="candidate"
                  label={t('seniorityMeter', { level: tl(profile.seniority) })}
                />
              </dd>
            </div>
            <div className="space-y-2 bg-panel px-4 py-3">
              <dt className="label-mono text-text-3">{t('experience')}</dt>
              <dd className="font-condensed text-2xl font-semibold tabular-nums">
                {t('years', { n: profile.yearsOfExperience })}
              </dd>
            </div>
            <div className="col-span-2 space-y-2 bg-panel px-4 py-3 sm:col-span-1">
              <dt className="label-mono text-text-3">{t('languages')}</dt>
              <dd className="text-sm">
                {profile.languages.length ? profile.languages.join(' · ') : '—'}
              </dd>
            </div>
          </dl>
          <p className="leading-7 text-text-2">{profile.summary}</p>
        </HudFrame>
      </motion.div>

      <motion.section {...rise(1)} aria-labelledby="profile-skills" className="space-y-3">
        <h2 id="profile-skills" className="label-mono text-text-3">
          {t('skills', { n: profile.skills.length })}
        </h2>
        <ul className="flex flex-wrap gap-1.5">
          {profile.skills.map((skill) => (
            <li key={skill}>
              <Tag tone="candidate">{skill}</Tag>
            </li>
          ))}
        </ul>
      </motion.section>

      <motion.section {...rise(2)} aria-labelledby="profile-timeline" className="space-y-3">
        <h2 id="profile-timeline" className="label-mono text-text-3">
          {t('timeline')}
        </h2>
        {profile.experience.length === 0 ? (
          <p className="text-sm text-text-3">{t('noExperience')}</p>
        ) : (
          <ol className="relative space-y-6 border-l border-border pl-6">
            {profile.experience.map((item, index) => (
              <li key={`${item.company}-${index}`} className="relative">
                <span
                  aria-hidden
                  className="absolute -left-[1.6rem] top-1.5 size-2.5 border border-candidate bg-background"
                />
                <p className="font-medium">
                  {item.role} <span className="text-text-3">@</span> {item.company}
                </p>
                <p className="font-mono text-xs text-text-3">{t('years', { n: item.years })}</p>
                {item.highlights.length ? (
                  <ul className="mt-2 space-y-1 text-sm text-text-2">
                    {item.highlights.map((h, i) => (
                      <li key={i} className="flex gap-2">
                        <span aria-hidden className="text-amber-text">
                          ›
                        </span>
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </motion.section>
      <p className="text-xs text-text-3">{t('aiDisclaimer')}</p>
    </div>
  );
}

/**
 * CV con URL firmada de 5 min. Dos pasos a propósito: pedir la URL justo antes de abrirla y
 * mostrar un enlace real (rel="noopener noreferrer", nueva pestaña): sin bloqueadores de popups.
 */
function CvPanel({ candidate }: { candidate: Candidate }) {
  const t = useTranslations('candidateDetail');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const { organization } = useSession();
  const [signed, setSigned] = useState<SignedUrl | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!signed) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 15_000);
    return () => {
      window.clearInterval(id);
    };
  }, [signed]);

  const expired = signed ? new Date(signed.expiresAt).getTime() <= now : false;

  const request = async () => {
    setLoading(true);
    setError(null);
    try {
      const url = await hiringApi.getCandidateCv(organization.id, candidate.id);
      setSigned(url);
      setNow(Date.now());
    } catch (e) {
      setError(isApiError(e) ? e.code : 'internal');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section aria-labelledby="cv-title" className="space-y-3 border border-border bg-panel p-5">
      <h2 id="cv-title" className="label-mono text-text-3">
        {t('cvTitle')}
      </h2>
      {!candidate.hasCv ? (
        <p className="text-sm text-text-3">{t('noCv')}</p>
      ) : signed && !expired ? (
        <div className="space-y-2">
          <a
            href={signed.url}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ className: 'w-full' })}
          >
            {t('openCv')} ↗
          </a>
          <p className="font-mono text-xs text-text-3">
            {t('expires', { at: dates.dateTime(signed.expiresAt) })}
          </p>
        </div>
      ) : (
        <Button
          variant="outline"
          className="w-full"
          onClick={() => void request()}
          loading={loading}
        >
          {expired ? t('renewCv') : t('viewCv')}
        </Button>
      )}
      {error ? <Notice tone="fail">{apiErrorText(error)}</Notice> : null}
    </section>
  );
}

/** Enlaces que el aspirante dio al aplicar: se pintan como texto, el servidor nunca los visita. */
function CandidateLinks({ links }: { links: readonly string[] }) {
  const t = useTranslations('candidateDetail');
  if (links.length === 0) return null;
  return (
    <section
      aria-labelledby="candidate-links-title"
      className="space-y-3 border border-border bg-panel p-5"
    >
      <h2 id="candidate-links-title" className="label-mono text-text-3">
        {t('linksTitle')}
      </h2>
      <ul className="space-y-2">
        {links.map((link) => {
          const href = safeExternalLink(link);
          return (
            <li key={link} className="space-y-0.5">
              <p className="label-mono text-text-3">{linkLabel(link)}</p>
              {href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="block break-all font-mono text-xs text-candidate underline underline-offset-4"
                >
                  {link}
                </a>
              ) : (
                <span className="block break-all font-mono text-xs text-text-2">{link}</span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-text-3">{t('linksNote')}</p>
    </section>
  );
}

/** Entrevistas de este candidato con su estado y la decisión (descartado, avanzado...). */
function CandidateInterviews({ candidateId }: { candidateId: string }) {
  const t = useTranslations('candidateDetail');
  const ts = useTranslations('interviews.statuses');
  const { organization } = useSession();
  // Filtradas en la API (no se baja la lista de la empresa); paginadas por si son muchas.
  const list = useCursorList(
    `candidate-interviews:${organization.id}:${candidateId}`,
    (cursor, signal) => hiringApi.listInterviews(organization.id, signal, { candidateId, cursor }),
  );
  const state = list.resource;
  return (
    <section
      aria-labelledby="candidate-interviews-title"
      className="space-y-3 border border-border bg-panel p-5"
    >
      <h2 id="candidate-interviews-title" className="label-mono text-text-3">
        {t('interviewsTitle')}
      </h2>
      {state.status === 'loading' ? (
        <Skeleton className="h-12" />
      ) : state.status === 'error' ? (
        <p className="text-sm text-text-3">{t('interviewsError')}</p>
      ) : state.data.length === 0 ? (
        <p className="text-sm text-text-3">{t('noInterviews')}</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {state.data.map((i) => (
              <li
                key={i.id}
                data-row-key={i.id}
                tabIndex={-1}
                className="space-y-2 py-3 first:pt-0 last:pb-0 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Link
                  href={`/app/interviews/${i.id}`}
                  className="block font-medium hover:text-amber-text"
                >
                  {i.jobTitle}
                </Link>
                <span className="flex flex-wrap gap-2">
                  <StatusChip tone={interviewTone(i.status)} label={ts(i.status)} />
                  <DecisionChip decision={i.decision} />
                </span>
              </li>
            ))}
          </ul>
          {list.loadingMore ? <SkeletonRows rows={1} className="border-x-0" /> : null}
          <ListLoadMore list={list} className="-mx-5 -mb-5 border-x-0" />
        </>
      )}
    </section>
  );
}

function ProfileSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-3/4" />
      <div className="grid grid-cols-3 gap-px">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
      <Skeleton className="h-24" />
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-6 w-20" />
        ))}
      </div>
      <Skeleton className="h-40" />
    </div>
  );
}
