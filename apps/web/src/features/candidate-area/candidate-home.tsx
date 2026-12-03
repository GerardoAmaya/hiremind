'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import type { BehavioralRoundSummary } from '@hiremind/shared';
import { buttonVariants, cn, MonoLabel, Skeleton, StatusChip, Tag } from '@hiremind/ui';
import { candidateApi, type CandidateHome as CandidateHomeData } from '@/lib/api/candidate';
import {
  BEHAVIORAL_PATH,
  behavioralAction,
  behavioralSummaryOf,
  type BehavioralAction,
} from '@/lib/candidate/rounds';

const LATER_ROUNDS = [
  { id: 'challenge', computer: true },
  { id: 'review', computer: false },
  { id: 'defense', computer: true },
] as const;

/**
 * Inicio del candidato tras el consentimiento: las cuatro rondas en orden, con la conductual
 * accionable según su estado (empezar, reconectar o lista) y las demás como próximas.
 */
export function CandidateHome({
  interview,
  titleSlot,
}: {
  interview: CandidateHomeData;
  /** Título enfocable de la pantalla (lo pone el flujo para mover el foco al cambiar de vista). */
  titleSlot: (text: string) => ReactNode;
}) {
  const t = useTranslations('candidate.home');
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

  if (!summary) {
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

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <MonoLabel className={cn('block', action === 'done' ? 'text-pass' : 'text-amber-text')}>
          {interview.organizationName}
          {' // '}
          {interview.jobTitle}
        </MonoLabel>
        {titleSlot(t(`title.${action}`))}
        <p className="text-lg text-text-2">
          {t(`lede.${action}`, { persona, n: summary.reconnectsLeft })}
        </p>
      </div>

      <section aria-labelledby="rounds-title" className="space-y-3">
        <h2 id="rounds-title" className="label-mono text-text-3">
          {t('roundsTitle')}
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          <BehavioralRow action={action} persona={persona} />
          {LATER_ROUNDS.map((round, index) => (
            <li key={round.id} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4 py-4">
              <span className="font-mono text-xs text-text-3">
                {String(index + 2).padStart(2, '0')}
              </span>
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-text-2">{t(`rounds.${round.id}.title`)}</p>
                  <StatusChip tone="neutral" label={t('upcoming')} />
                </div>
                <p className="text-sm text-text-3">{t(`rounds.${round.id}.body`)}</p>
                {round.computer ? <Tag>{t('needsComputer')}</Tag> : null}
              </div>
            </li>
          ))}
        </ol>
        <p className="text-sm text-text-3">{t('devices')}</p>
      </section>
    </div>
  );
}

function BehavioralRow({ action, persona }: { action: BehavioralAction; persona: string }) {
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
    <li className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 bg-panel-raised px-4 py-5">
      <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-amber" />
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
