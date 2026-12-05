'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CandidateApplication,
  CandidateApplicationStatus,
  CandidateInterviewAccess,
} from '@hiremind/shared';
import { Button, ConfirmDialog, Icon, Notice, Skeleton, StatusChip, cn } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { careersPath } from '@/lib/api/careers';
import { isApiError } from '@/lib/api/errors';

type Load =
  { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; items: CandidateApplication[] };

const STEPS = ['sent', 'review', 'invite'] as const;

/** Paso alcanzado en la pista (0..2) y si el proceso terminó sin seguir. */
export function trackOf(status: CandidateApplicationStatus): { reached: number; closed: boolean } {
  switch (status) {
    case 'SUBMITTED':
      return { reached: 0, closed: false };
    case 'IN_REVIEW':
      return { reached: 1, closed: false };
    case 'INVITED':
      return { reached: 2, closed: false };
    case 'NOT_SELECTED':
      return { reached: 1, closed: true };
  }
}

const CHIP_TONE = {
  SUBMITTED: 'neutral',
  IN_REVIEW: 'candidate',
  INVITED: 'pass',
  NOT_SELECTED: 'neutral',
} as const;

type ResendState = 'idle' | 'sending' | 'sent' | 'rate' | 'closed' | 'failed';

function resendFailure(error: unknown): ResendState {
  if (isApiError(error) && error.status === 429) return 'rate';
  if (isApiError(error) && error.status === 409) return 'closed';
  return 'failed';
}

type OpenState = 'idle' | 'opening' | 'unavailable' | 'rate' | 'failed';

function openFailure(error: unknown): OpenState {
  if (isApiError(error) && error.status === 429) return 'rate';
  // 409: ya no es usable (terminó, venció o se cerró); 404: dejó de ser de esta cuenta.
  if (isApiError(error) && (error.status === 409 || error.status === 404)) return 'unavailable';
  return 'failed';
}

/** Mensaje e ícono del bloque de invitación según el estado de la entrevista. */
const INTERVIEW_COPY = {
  available: { icon: 'mic', tone: 'text-pass', text: 'interviewReady' },
  in_review: { icon: 'loader', tone: 'text-candidate', text: 'interviewInReview' },
  expired: { icon: 'clock', tone: 'text-amber-text', text: 'interviewExpired' },
  ended: { icon: 'clock', tone: 'text-text-3', text: 'interviewEnded' },
  completed: { icon: 'check', tone: 'text-pass', text: 'interviewCompleted' },
  closed: { icon: 'warning', tone: 'text-text-3', text: 'interviewClosed' },
} as const satisfies Record<CandidateInterviewAccess, { icon: string; tone: string; text: string }>;

/**
 * Marco de la fila: verde solo cuando hay algo que hacer ya (entrar o esperar el correo), ámbar si
 * el link se puede renovar y neutro cuando la entrevista terminó o se cerró.
 */
function rowBorder(status: CandidateApplicationStatus, interview: CandidateInterviewAccess | null) {
  if (status !== 'INVITED') return 'border-border';
  if (interview === null || interview === 'available') return 'border-pass/50';
  if (interview === 'expired') return 'border-amber/40';
  return 'border-border';
}

/**
 * "Mis aplicaciones": solo el avance de cada una (enviada, en revisión, invitación o cerrada);
 * nunca notas, puntajes ni motivos de la empresa. Incluye las hechas como invitado con el mismo
 * correo verificado. Por fila: ir a la vacante, entrar a la entrevista (si está lista) o reenviar
 * la invitación, y borrar los datos en esa empresa.
 */
export function ApplicationsList() {
  const t = useTranslations('candidateAccount.applications');
  const format = useFormatter();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [target, setTarget] = useState<CandidateApplication | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<{ tone: 'pass' | 'fail'; text: string } | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  // Tras borrar, la fila del botón desaparece: el foco va al resultado (si no, cae a <body>).
  useEffect(() => {
    if (message) messageRef.current?.focus();
  }, [message]);

  const fetchList = useCallback((signal?: AbortSignal) => {
    candidateAccountApi
      .applications(signal)
      .then((items) => {
        setLoad({ kind: 'ready', items });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setLoad({ kind: 'failed' });
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchList(controller.signal);
    return () => {
      controller.abort();
    };
  }, [fetchList]);

  const confirmDelete = async () => {
    if (!target) return;
    setDeleting(true);
    try {
      await candidateAccountApi.deleteDataAt(target.id);
      setMessage({ tone: 'pass', text: t('deleted', { org: target.organizationName }) });
      setLoad((prev) =>
        prev.kind === 'ready'
          ? { kind: 'ready', items: prev.items.filter((item) => item.id !== target.id) }
          : prev,
      );
      setTarget(null);
    } catch {
      setMessage({ tone: 'fail', text: t('deleteFailed') });
      setTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="font-condensed text-4xl font-semibold tracking-tight sm:text-5xl">
          {t('title')}
        </h1>
        <p className="max-w-[60ch] text-text-2">{t('lead')}</p>
      </header>

      {message ? (
        <Notice ref={messageRef} tone={message.tone}>
          {message.text}
        </Notice>
      ) : null}

      {load.kind === 'loading' ? (
        <div className="space-y-3" aria-busy>
          <span className="sr-only">{t('loading')}</span>
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : load.kind === 'failed' ? (
        <div className="space-y-3">
          <Notice tone="fail">{t('loadFailed')}</Notice>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLoad({ kind: 'loading' });
              fetchList();
            }}
          >
            {t('retry')}
          </Button>
        </div>
      ) : load.items.length === 0 ? (
        <div className="border border-dashed border-border px-6 py-12">
          <Icon name="inbox" size={22} className="text-text-3" />
          <h2 className="mt-4 font-condensed text-2xl font-medium">{t('emptyTitle')}</h2>
          <p className="mt-2 max-w-[52ch] text-text-2">{t('emptyBody')}</p>
        </div>
      ) : (
        <ul className="space-y-4">
          {load.items.map((item) => (
            <ApplicationRow
              key={item.id}
              item={item}
              submitted={format.dateTime(new Date(item.submittedAt), { dateStyle: 'medium' })}
              onDelete={() => {
                setMessage(null);
                setTarget(item);
              }}
              onStale={() => {
                fetchList();
              }}
            />
          ))}
        </ul>
      )}

      <p className="flex items-start gap-2 text-sm text-text-3">
        <Icon name="shield" className="mt-0.5 shrink-0" />
        {t('privacyNote')}
      </p>

      <ConfirmDialog
        open={target !== null}
        title={t('deleteTitle', { org: target?.organizationName ?? '' })}
        confirmLabel={t('deleteConfirm')}
        cancelLabel={t('deleteCancel')}
        tone="danger"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          setTarget(null);
        }}
      >
        {t('deleteBody', { org: target?.organizationName ?? '' })}
      </ConfirmDialog>
    </div>
  );
}

function ApplicationRow({
  item,
  submitted,
  onDelete,
  onStale,
}: {
  readonly item: CandidateApplication;
  readonly submitted: string;
  readonly onDelete: () => void;
  /** El estado de la entrevista cambió en el servidor: recargar la lista. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('candidateAccount.applications');
  const router = useRouter();
  const { reached, closed } = trackOf(item.status);
  const titleId = `application-${item.id}`;
  const [resend, setResend] = useState<ResendState>('idle');
  const [open, setOpen] = useState<OpenState>('idle');
  const statusRef = useRef<HTMLParagraphElement>(null);
  const interview = item.status === 'INVITED' ? item.interview : null;
  // Se ofrece reenviar sin estado conocido, con la entrevista lista o con un link renovable;
  // nunca si terminó, está en evaluación, venció del todo (ended) o se cerró.
  const canResend = interview === null || interview === 'available' || interview === 'expired';
  const copy = interview === null ? null : INTERVIEW_COPY[interview];

  // Si abrir falla, el botón se deshabilita o desaparece al recargar: el foco va al mensaje de la
  // fila (si no, cae a <body> y el teclado pierde su lugar). Igual si el reenvío queda cerrado.
  useEffect(() => {
    if (open === 'unavailable' || open === 'rate' || open === 'failed' || resend === 'closed') {
      statusRef.current?.focus();
    }
  }, [open, resend]);

  const resendInvitation = async () => {
    // Un mensaje viejo de "Ir a la entrevista" no debe tapar el resultado de este reenvío.
    setOpen((current) => (current === 'unavailable' ? current : 'idle'));
    setResend('sending');
    try {
      await candidateAccountApi.resendInvitation(item.id);
      setResend('sent');
      // Link renovado en el servidor: recargar para que aparezca "Ir a la entrevista".
      if (interview !== 'available') onStale();
    } catch (error) {
      const failure = resendFailure(error);
      setResend(failure);
      // 409: la entrevista ya no admite reenvío (terminó o venció del todo): refrescar su estado.
      if (failure === 'closed') onStale();
    }
  };

  const openInterview = async () => {
    setResend((current) => (current === 'rate' || current === 'failed' ? 'idle' : current));
    setOpen('opening');
    try {
      const session = await candidateAccountApi.openInterview(item.id);
      // La cookie de entrevista ya quedó fijada: el área de entrevista la retoma sola.
      router.push(session.url);
    } catch (error) {
      const failure = openFailure(error);
      setOpen(failure);
      if (failure === 'unavailable') onStale();
    }
  };

  return (
    <li
      aria-labelledby={titleId}
      className={cn('relative border bg-panel', rowBorder(item.status, interview))}
    >
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 pb-4 pt-5">
        <div className="min-w-0 space-y-1">
          <h2 id={titleId} className="font-condensed text-2xl font-medium leading-tight">
            {item.jobTitle}
          </h2>
          <p className="text-sm text-text-2">
            {item.organizationName}
            <span className="text-text-3"> / {t('submitted', { date: submitted })}</span>
          </p>
        </div>
        <StatusChip
          tone={CHIP_TONE[item.status]}
          label={t(`status.${item.status}`)}
          live={item.status === 'IN_REVIEW'}
        />
      </div>

      {/* Pista de avance: una secuencia real (enviada → revisión → entrevista). */}
      <ol
        aria-label={t('trackLabel')}
        className="grid grid-cols-3 gap-px border-y border-border bg-border"
      >
        {STEPS.map((step, index) => {
          const done = index <= reached;
          const stopped = closed && index === reached + 1;
          const current = !closed && index === reached;
          return (
            <li
              key={step}
              aria-current={current ? 'step' : undefined}
              className="flex items-center gap-2 bg-panel px-3 py-2.5 sm:px-5"
            >
              <span
                aria-hidden
                className={cn(
                  'h-1 w-5 shrink-0',
                  stopped ? 'bg-text-3/40' : done ? 'bg-candidate' : 'bg-border',
                )}
              />
              <span
                className={cn(
                  'truncate text-xs sm:text-sm',
                  done ? 'text-foreground' : 'text-text-3',
                  stopped && 'line-through',
                )}
              >
                {t(`steps.${step}`)}
              </span>
              <span className="sr-only">
                {current ? t('stepCurrent') : done ? t('stepDone') : t('stepPending')}
              </span>
            </li>
          );
        })}
      </ol>

      {item.status === 'INVITED' ? (
        <div className="space-y-3 border-b border-border px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex min-w-0 flex-1 basis-72 items-start gap-3 text-sm text-text-2">
              <Icon
                name={copy?.icon ?? 'mailCheck'}
                className={cn('mt-0.5 shrink-0', copy?.tone ?? 'text-pass')}
              />
              <span>
                {interview !== null ? (
                  <span className="label-mono mr-2 text-text-3">
                    {t(`interviewState.${interview}`)}
                  </span>
                ) : null}
                {copy ? t(copy.text) : t('invited')}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {canResend ? (
                <Button
                  size="sm"
                  variant={interview === 'available' ? 'outline' : 'primary'}
                  loading={resend === 'sending'}
                  disabled={resend === 'sent' || resend === 'closed'}
                  onClick={() => void resendInvitation()}
                >
                  <Icon name="send" />
                  {resend === 'sending' ? t('resending') : t('resend')}
                </Button>
              ) : null}
              {interview === 'available' ? (
                <Button
                  size="sm"
                  loading={open === 'opening'}
                  disabled={open === 'unavailable'}
                  onClick={() => void openInterview()}
                >
                  {open === 'opening' ? t('openingInterview') : t('goToInterview')}
                  <Icon name="arrowRight" />
                </Button>
              ) : null}
            </div>
          </div>
          <p
            ref={statusRef}
            role="status"
            tabIndex={-1}
            className="focus-visible:outline-offset-2 empty:sr-only"
          >
            {open === 'unavailable' ? (
              <span className="text-sm text-text-3">{t('interviewUnavailable')}</span>
            ) : open === 'rate' ? (
              <span className="text-sm text-amber-text">{t('interviewRate')}</span>
            ) : open === 'failed' ? (
              <span className="text-sm text-fail">{t('interviewFailed')}</span>
            ) : resend === 'sent' ? (
              <span className="text-sm text-pass">{t('resent')}</span>
            ) : resend === 'rate' ? (
              <span className="text-sm text-amber-text">{t('resendRate')}</span>
            ) : resend === 'closed' ? (
              <span className="text-sm text-text-3">{t('resendClosed')}</span>
            ) : resend === 'failed' ? (
              <span className="text-sm text-fail">{t('resendFailed')}</span>
            ) : null}
          </p>
        </div>
      ) : null}
      {item.status === 'NOT_SELECTED' ? (
        <p className="border-b border-border px-5 py-3 text-sm text-text-3">{t('notSelected')}</p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        {item.organizationSlug ? (
          <Link
            href={careersPath(item.organizationSlug, item.jobId)}
            className="inline-flex items-center gap-2 text-sm text-candidate underline-offset-4 hover:underline"
          >
            {t('viewJob')}
            <Icon name="arrowUpRight" />
          </Link>
        ) : (
          <span className="text-sm text-text-3">{t('jobGone')}</span>
        )}
        <Button variant="ghost" size="sm" onClick={onDelete}>
          <Icon name="trash" />
          {t('deleteData')}
        </Button>
      </div>
    </li>
  );
}
