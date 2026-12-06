'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import type {
  BehavioralRoundSummary,
  ChallengeTemplateKey,
  DefenseCandidateStatus,
  TechnicalInterviewCandidateStatus,
} from '@hiremind/shared';
import { buttonVariants, cn, MonoLabel, Skeleton, StatusChip, Tag } from '@hiremind/ui';
import { candidateApi, type CandidateHome as CandidateHomeData } from '@/lib/api/candidate';
import { DataDeletionPanel } from './candidate-closing';
import { defenseApi } from '@/lib/api/defense';
import {
  CASE_PATH,
  challengePathFor,
  challengeStepOf,
  DELIVERABLE_PATH,
  type ChallengeStep,
} from '@/lib/challenge/challenge';
import {
  BEHAVIORAL_PATH,
  behavioralAction,
  behavioralSummaryOf,
  type BehavioralAction,
} from '@/lib/candidate/rounds';
import {
  DEFENSE_PATH,
  defenseAction,
  defenseActionFromInterview,
  type DefenseAction,
} from '@/lib/defense/status';
import { technicalApi } from '@/lib/api/technical';
import {
  TECHNICAL_PATH,
  technicalAction,
  technicalActionFromInterview,
  type TechnicalAction,
} from '@/lib/technical/status';

/** Estado de la defensa en el inicio: acción + persona (solo si se pidió GET /candidate/defense). */
interface DefenseStep {
  readonly action: DefenseAction;
  readonly persona: string | null;
}

interface HomeProps {
  readonly interview: CandidateHomeData;
  /** Título enfocable de la pantalla (lo pone el flujo para mover el foco al cambiar de vista). */
  readonly titleSlot: (text: string) => ReactNode;
}

/**
 * Inicio del candidato tras el consentimiento: las rondas de su vacante en orden. Modo CHALLENGE:
 * conductual, reto, revisión y defensa. Modo TECHNICAL_INTERVIEW: conductual y entrevista técnica.
 */
export function CandidateHome(props: HomeProps) {
  return props.interview.evaluationMode === 'TECHNICAL_INTERVIEW' ? (
    <TechnicalHome {...props} />
  ) : (
    <ChallengeHome {...props} />
  );
}

/** Resumen de la conductual: el de la respuesta o, en BEHAVIORAL sin resumen, el estado real. */
function useBehavioralSummary(interview: CandidateHomeData): BehavioralRoundSummary | null {
  const [summary, setSummary] = useState<BehavioralRoundSummary | null>(() =>
    behavioralSummaryOf(interview),
  );

  // En BEHAVIORAL sin resumen (respuesta del canje) se pide el estado real de la ronda.
  useEffect(() => {
    if (summary) return;
    const controller = new AbortController();
    candidateApi
      .current(controller.signal)
      .then((fresh) => {
        setSummary(behavioralSummaryOf(fresh) ?? { status: 'IN_PROGRESS', reconnectsLeft: 1 });
      })
      .catch(() => {
        // Sin red: se ofrece retomar; el ticket responde 409 si ya no se puede.
        if (!controller.signal.aborted) setSummary({ status: 'IN_PROGRESS', reconnectsLeft: 1 });
      });
    return () => {
      controller.abort();
    };
  }, [summary]);
  return summary;
}

/** Modo CHALLENGE: las cuatro rondas, con la conductual y la defensa accionables según su estado. */
function ChallengeHome({ interview, titleSlot }: HomeProps) {
  const t = useTranslations('candidate.home');
  const summary = useBehavioralSummary(interview);

  // En DEFENSE se pide el estado de la defensa (banco en preparación, listo, no disponible...).
  const fromInterview = defenseActionFromInterview(interview.status);
  const [defense, setDefense] = useState<DefenseStep | null>(() =>
    fromInterview ? { action: fromInterview, persona: null } : null,
  );
  useEffect(() => {
    if (defense) return;
    const controller = new AbortController();
    defenseApi
      .status(controller.signal)
      .then((status: DefenseCandidateStatus) => {
        setDefense({ action: defenseAction(status), persona: status.persona.name });
      })
      .catch(() => {
        // Sin estado: se ofrece entrar; la sala dice si está lista o en preparación.
        if (!controller.signal.aborted) setDefense({ action: 'start', persona: null });
      });
    return () => {
      controller.abort();
    };
  }, [defense]);

  if (!summary || !defense) {
    return (
      <div className="space-y-6" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const action = behavioralAction(summary);
  const persona = interview.behavioralPersona.name;
  const challenge = challengeStepOf(interview.status, interview.challenge?.status);
  // Con la conductual lista y el reto abierto, el titular apunta al reto; en DEFENSE, a la defensa.
  const headline =
    interview.status === 'DEFENSE'
      ? 'defense'
      : action === 'done' && challenge === 'open'
        ? 'challenge'
        : action;
  // F4.5: el reto puede ser de código (/i/challenge), un entregable (/i/deliverable) o, desde
  // F4.5b, un caso en Excel (/i/case).
  const challengeHref = challengePathFor(interview.challenge);
  const variant = challengeVariant(challengeHref, interview.challenge?.template);
  const ledeKey =
    headline === 'defense'
      ? (`lede.defense_${defense.action}` as const)
      : headline === 'challenge' && variant !== 'code'
        ? (`lede.challenge_${variant}` as const)
        : (`lede.${headline}` as const);
  const reviewDone = challenge === 'done' && interview.status !== 'GRADING';

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <MonoLabel className={cn('block', action === 'done' ? 'text-pass' : 'text-amber-text')}>
          {interview.organizationName}
          {' // '}
          {interview.jobTitle}
        </MonoLabel>
        {titleSlot(t(`title.${headline}`))}
        <p className="text-lg text-text-2">
          {t(ledeKey, {
            persona: headline === 'defense' ? (defense.persona ?? persona) : persona,
            n: summary.reconnectsLeft,
          })}
        </p>
      </div>

      <section aria-labelledby="rounds-title" className="space-y-3">
        <h2 id="rounds-title" className="label-mono text-text-3">
          {t('roundsTitle')}
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          <BehavioralRow
            action={action}
            persona={persona}
            active={headline !== 'challenge' && headline !== 'defense'}
          />
          <ChallengeRow
            step={challenge}
            active={headline === 'challenge'}
            href={challengeHref}
            variant={variant}
          />
          <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4 py-4">
            <span
              className={cn('font-mono text-xs', reviewDone ? 'text-amber-text' : 'text-text-3')}
            >
              03
            </span>
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-text-2">{t('rounds.review.title')}</p>
                <StatusChip
                  tone={reviewDone ? 'pass' : interview.status === 'GRADING' ? 'amber' : 'neutral'}
                  live={interview.status === 'GRADING'}
                  label={
                    reviewDone
                      ? t('chip.done')
                      : interview.status === 'GRADING'
                        ? t('chip.reviewRunning')
                        : t('upcoming')
                  }
                />
              </div>
              <p className="text-sm text-text-3">{t('rounds.review.body')}</p>
            </div>
          </li>
          <DefenseRow action={defense.action} active={headline === 'defense'} />
        </ol>
        <p className="text-sm text-text-3">{t('devices')}</p>
      </section>

      <DataDeletionPanel />
    </div>
  );
}

/** Estado de la entrevista técnica en el inicio: acción + entrevistador (si se pidió el estado). */
interface TechnicalStep {
  readonly action: TechnicalAction;
  readonly persona: string | null;
}

/**
 * Modo TECHNICAL_INTERVIEW: conductual y luego la entrevista técnica por voz (sin reto, revisión
 * ni defensa). El estado técnico solo se pide cuando la conductual terminó o ya está en TECHNICAL.
 */
function TechnicalHome({ interview, titleSlot }: HomeProps) {
  const t = useTranslations('candidate.home');
  const summary = useBehavioralSummary(interview);
  const behavioralDone = summary !== null && behavioralAction(summary) === 'done';
  const fromInterview = technicalActionFromInterview(interview.status, behavioralDone);
  const [fetched, setFetched] = useState<TechnicalStep | null>(null);
  const needsFetch = summary !== null && fromInterview === null;

  useEffect(() => {
    if (!needsFetch || fetched) return;
    const controller = new AbortController();
    technicalApi
      .status(controller.signal)
      .then((status: TechnicalInterviewCandidateStatus) => {
        setFetched({ action: technicalAction(status), persona: status.persona.name });
      })
      .catch(() => {
        // Sin estado: se ofrece entrar; la sala dice si ya se puede.
        if (!controller.signal.aborted) setFetched({ action: 'start', persona: null });
      });
    return () => {
      controller.abort();
    };
  }, [needsFetch, fetched]);

  const technical: TechnicalStep | null =
    fromInterview !== null ? { action: fromInterview, persona: null } : fetched;

  if (!summary || !technical) {
    return (
      <div className="space-y-6" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const action = behavioralAction(summary);
  const persona = interview.behavioralPersona.name;
  const technicalActive = action === 'done';
  const ledeKey = technicalActive
    ? (`lede.technical_${technical.action}` as const)
    : (`lede.${action}` as const);

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <MonoLabel className={cn('block', action === 'done' ? 'text-pass' : 'text-amber-text')}>
          {interview.organizationName}
          {' // '}
          {interview.jobTitle}
        </MonoLabel>
        {titleSlot(technicalActive ? t('title.technical') : t(`title.${action}`))}
        <p className="text-lg text-text-2">
          {t(ledeKey, {
            persona: technicalActive ? (technical.persona ?? t('technicalPersona')) : persona,
            n: summary.reconnectsLeft,
          })}
        </p>
      </div>

      <section aria-labelledby="rounds-title" className="space-y-3">
        <h2 id="rounds-title" className="label-mono text-text-3">
          {t('roundsTitle')}
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          <BehavioralRow action={action} persona={persona} active={!technicalActive} />
          <TechnicalRow action={technical.action} active={technicalActive} />
        </ol>
        <p className="text-sm text-text-3">{t('devicesTechnical')}</p>
      </section>

      <DataDeletionPanel />
    </div>
  );
}

/** Fila de la entrevista técnica: próxima, accionable (empezar o reconectar), sin reconexiones o lista. */
function TechnicalRow({ action, active }: { action: TechnicalAction; active: boolean }) {
  const t = useTranslations('candidate.home');
  const chip = {
    locked: { tone: 'neutral' as const, label: t('upcoming') },
    start: { tone: 'amber' as const, label: t('chip.start') },
    reconnect: { tone: 'candidate' as const, label: t('chip.reconnect') },
    contact: { tone: 'fail' as const, label: t('chip.contact') },
    done: { tone: 'pass' as const, label: t('chip.done') },
  }[action];
  const open = action === 'start' || action === 'reconnect';
  return (
    <li
      className={cn(
        'relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4',
        active ? 'bg-panel-raised py-5' : 'py-4',
      )}
    >
      {active ? <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-amber" /> : null}
      <span
        className={cn('font-mono text-xs', action === 'locked' ? 'text-text-3' : 'text-amber-text')}
      >
        02
      </span>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            className={cn(
              active ? 'font-condensed text-xl font-medium' : 'font-medium',
              action === 'locked' && 'text-text-2',
            )}
          >
            {t('rounds.technical.title')}
          </p>
          <StatusChip tone={chip.tone} label={chip.label} live={action === 'reconnect'} />
        </div>
        <p className={cn('text-sm', action === 'locked' ? 'text-text-3' : 'text-text-2')}>
          {action === 'contact' ? t('contactBody') : t('rounds.technical.body')}
        </p>
        {open ? (
          <Link
            href={TECHNICAL_PATH}
            className={cn(buttonVariants({ size: 'lg' }), 'w-full sm:w-auto')}
          >
            {action === 'start' ? t('technicalCta') : t('reconnectCta')}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

function BehavioralRow({
  action,
  persona,
  active,
}: {
  action: BehavioralAction;
  persona: string;
  active: boolean;
}) {
  const t = useTranslations('candidate.home');
  const chip =
    action === 'done'
      ? { tone: 'pass' as const, label: t('chip.done') }
      : action === 'start'
        ? { tone: 'amber' as const, label: t('chip.start') }
        : action === 'reconnect'
          ? { tone: 'candidate' as const, label: t('chip.reconnect') }
          : { tone: 'fail' as const, label: t('chip.contact') };
  return (
    <li
      className={cn(
        'relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4 py-5',
        active && 'bg-panel-raised',
      )}
    >
      {active ? <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-amber" /> : null}
      <span className="font-mono text-xs text-amber-text">01</span>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-condensed text-xl font-medium">{t('rounds.behavioral.title')}</p>
          <StatusChip tone={chip.tone} label={chip.label} live={action === 'reconnect'} />
        </div>
        <p className="text-sm text-text-2">{t('rounds.behavioral.body', { persona })}</p>
        {action === 'start' || action === 'reconnect' ? (
          <Link
            href={BEHAVIORAL_PATH}
            className={cn(buttonVariants({ size: 'lg' }), 'w-full sm:w-auto')}
          >
            {action === 'start' ? t('startCta') : t('reconnectCta')}
          </Link>
        ) : action === 'contact' ? (
          <p className="border-l-2 border-fail pl-3 text-sm text-text-2">{t('contactBody')}</p>
        ) : null}
      </div>
    </li>
  );
}

type ChallengeVariant = 'code' | 'qa' | 'product' | 'hr' | 'accounting' | 'audit';

function challengeVariant(
  href: string,
  template: ChallengeTemplateKey | undefined,
): ChallengeVariant {
  if (href === CASE_PATH) return template === 'AUDIT' ? 'audit' : 'accounting';
  if (href === DELIVERABLE_PATH) return template === 'HR' ? 'hr' : 'product';
  return template === 'QA' ? 'qa' : 'code';
}

/** Fila del reto: próxima mientras no termine la conductual, accionable en CHALLENGE, luego entregada. */
function ChallengeRow({
  step,
  active,
  href,
  variant,
}: {
  step: ChallengeStep;
  active: boolean;
  href: string;
  variant: ChallengeVariant;
}) {
  const t = useTranslations('candidate.home');
  const chip =
    step === 'open'
      ? { tone: 'amber' as const, label: t('chip.challengeOpen') }
      : step === 'done'
        ? { tone: 'pass' as const, label: t('chip.challengeDone') }
        : { tone: 'neutral' as const, label: t('upcoming') };
  return (
    <li
      className={cn(
        'relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4',
        active ? 'bg-panel-raised py-5' : 'py-4',
      )}
    >
      {active ? <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-amber" /> : null}
      <span
        className={cn('font-mono text-xs', step === 'locked' ? 'text-text-3' : 'text-amber-text')}
      >
        02
      </span>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            className={cn(
              active ? 'font-condensed text-xl font-medium' : 'font-medium',
              step === 'locked' && 'text-text-2',
            )}
          >
            {t('rounds.challenge.title')}
          </p>
          <StatusChip tone={chip.tone} label={chip.label} />
        </div>
        <p className={cn('text-sm', step === 'locked' ? 'text-text-3' : 'text-text-2')}>
          {t(`rounds.challenge.body_${variant}`)}
        </p>
        {step === 'locked' ? (
          <Tag>{t('needsComputer')}</Tag>
        ) : (
          <Link
            href={href}
            className={cn(
              buttonVariants({
                size: step === 'open' ? 'lg' : 'md',
                variant: step === 'open' ? 'primary' : 'outline',
              }),
              'w-full sm:w-auto',
            )}
          >
            {step === 'open' ? t('challengeCta') : t('challengeView')}
          </Link>
        )}
      </div>
    </li>
  );
}

/** Fila de la defensa: próxima, en preparación, accionable (empezar o reconectar), no disponible o lista. */
function DefenseRow({ action, active }: { action: DefenseAction; active: boolean }) {
  const t = useTranslations('candidate.home');
  const chip = {
    locked: { tone: 'neutral' as const, label: t('upcoming') },
    preparing: { tone: 'amber' as const, label: t('chip.defensePreparing') },
    start: { tone: 'amber' as const, label: t('chip.start') },
    reconnect: { tone: 'candidate' as const, label: t('chip.reconnect') },
    contact: { tone: 'fail' as const, label: t('chip.contact') },
    unavailable: { tone: 'fail' as const, label: t('chip.defenseUnavailable') },
    done: { tone: 'pass' as const, label: t('chip.done') },
  }[action];
  const open = action === 'start' || action === 'reconnect';
  return (
    <li
      className={cn(
        'relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4',
        active ? 'bg-panel-raised py-5' : 'py-4',
      )}
    >
      {active ? <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-amber" /> : null}
      <span
        className={cn('font-mono text-xs', action === 'locked' ? 'text-text-3' : 'text-amber-text')}
      >
        04
      </span>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            className={cn(
              active ? 'font-condensed text-xl font-medium' : 'font-medium',
              action === 'locked' && 'text-text-2',
            )}
          >
            {t('rounds.defense.title')}
          </p>
          <StatusChip
            tone={chip.tone}
            label={chip.label}
            live={action === 'preparing' || action === 'reconnect'}
          />
        </div>
        <p className={cn('text-sm', action === 'locked' ? 'text-text-3' : 'text-text-2')}>
          {action === 'preparing'
            ? t('rounds.defense.preparing')
            : action === 'unavailable'
              ? t('rounds.defense.unavailable')
              : action === 'contact'
                ? t('contactBody')
                : t('rounds.defense.body')}
        </p>
        {open ? (
          <Link
            href={DEFENSE_PATH}
            className={cn(buttonVariants({ size: 'lg' }), 'w-full sm:w-auto')}
          >
            {action === 'start' ? t('defenseCta') : t('reconnectCta')}
          </Link>
        ) : action === 'locked' ? (
          <Tag>{t('needsComputer')}</Tag>
        ) : null}
      </div>
    </li>
  );
}
