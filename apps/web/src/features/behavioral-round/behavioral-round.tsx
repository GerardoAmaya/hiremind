'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BehavioralRoundSummary } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  cn,
  CountdownClock,
  MonoLabel,
  Notice,
  Skeleton,
  StatusIndicator,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { AvatarStage } from '@/features/voice-room/avatar-stage';
import { Message, Outcome, TicketError } from '@/features/voice-room/outcome';
import { Precheck } from '@/features/voice-room/precheck';
import { RoomPanel } from '@/features/voice-room/room-panel';
import { useVoiceCall } from '@/features/voice-room/use-voice-call';
import { behavioralApi } from '@/lib/api/behavioral';
import { candidateApi, type CandidateHome } from '@/lib/api/candidate';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { behavioralSummaryOf, canEnterRoom } from '@/lib/candidate/rounds';
import { CANDIDATE_HOME } from '@/lib/candidate/token';
import { TECHNICAL_PATH } from '@/lib/technical/status';
import { safeAvatarPath } from '@/lib/voice/avatar';
import { recoveryDecision } from '@/lib/voice/room';

type Load =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; interview: CandidateHome; summary: BehavioralRoundSummary };

/**
 * Ronda conductual del candidato: prueba de equipo -> conversación por voz -> cierre.
 * El escenario del avatar se monta una sola vez (ya en la prueba) para que el modelo 3D cargue
 * mientras el candidato revisa su micrófono.
 */
export function BehavioralRound({ wsUrl, avatarUrl }: { wsUrl: string; avatarUrl: string | null }) {
  const t = useTranslations('behavioral');
  const apiErrorText = useApiErrorText();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<'precheck' | 'room'>('precheck');
  const {
    room,
    outputRef,
    start: startCall,
    starting,
    ticketError,
    persona,
  } = useVoiceCall({
    wsUrl,
    requestTicket: behavioralApi.ticket,
  });

  useEffect(() => {
    const controller = new AbortController();
    candidateApi
      .current(controller.signal)
      .then((interview) => {
        const summary = behavioralSummaryOf(interview) ?? {
          status: 'IN_PROGRESS' as const,
          reconnectsLeft: 1,
        };
        setLoad({ status: 'ready', interview, summary });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isApiError(error) && (error.code === 'unauthorized' || error.code === 'forbidden')) {
          setLoad({ status: 'invalid' });
          return;
        }
        setLoad({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
      });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  const start = useCallback(async () => {
    const result = await startCall();
    if (result === 'session') setLoad({ status: 'invalid' });
    else if (result === 'started') setStep('room');
  }, [startCall]);

  const checkRecovery = useCallback(
    (signal: AbortSignal) =>
      candidateApi.current(signal).then((fresh) => recoveryDecision(fresh.behavioral ?? null)),
    [],
  );

  if (load.status === 'loading') {
    return (
      <div className="space-y-6" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="aspect-[16/10] w-full" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  if (load.status === 'invalid') {
    return (
      <Message label={t('invalid.label')} title={t('invalid.title')} body={t('invalid.body')} />
    );
  }
  if (load.status === 'error') {
    return (
      <div className="space-y-4">
        <Notice tone="fail">{apiErrorText(load.code)}</Notice>
        <Button
          variant="outline"
          onClick={() => {
            setLoad({ status: 'loading' });
            setAttempt((n) => n + 1);
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }

  const { interview, summary } = load;
  const organization = interview.organizationName;

  // Ya no hay nada que hacer aquí (ronda cerrada o sin reconexiones) y no venimos de la sala.
  if (step === 'precheck' && !canEnterRoom(summary) && room.state.outcome === null) {
    return summary.status === 'IN_PROGRESS' ? (
      <Message
        label={t('unavailable.label')}
        title={t('unavailable.contactTitle')}
        body={t('unavailable.contactBody', { organization })}
        back
      />
    ) : (
      <Message
        label={t('unavailable.label')}
        title={t('unavailable.doneTitle')}
        body={t('unavailable.doneBody')}
        back
      />
    );
  }

  const personaName = persona?.name ?? interview.behavioralPersona.name;
  const outcome = room.state.outcome;
  const live = room.state.phase === 'live';
  const ended = step === 'room' && outcome !== null;

  if (step === 'room' && outcome?.kind === 'finished') {
    return (
      <Thanks
        reason={outcome.reason}
        persona={personaName}
        technical={interview.evaluationMode === 'TECHNICAL_INTERVIEW'}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <MonoLabel className="text-amber-text">
          {t('eyebrow')}
          {' // '}
          {step === 'precheck' ? t('stepPrecheck') : t('stepRoom')}
        </MonoLabel>
        <MonoLabel className="text-text-3">{organization}</MonoLabel>
      </div>
      <h1 id="candidate-step-title" tabIndex={-1} className="sr-only">
        {step === 'precheck' ? t('titlePrecheck') : t('titleRoom', { persona: personaName })}
      </h1>

      <AvatarStage
        avatarUrl={safeAvatarPath(persona?.avatarUrl) ?? avatarUrl}
        personaName={personaName}
        roleLabel={t('personaRole')}
        mode={room.state.interviewer}
        live={live}
        outputRef={outputRef}
        overlay={
          step === 'room' ? (
            <div className="flex flex-col items-end gap-2 bg-code/80 px-2 py-1.5">
              <CountdownClock
                seconds={room.state.remainingSeconds}
                label={t('room.timeLeft')}
                warnLabel={t('room.lastMinute')}
              />
              <StatusIndicator
                tone={room.state.connected ? 'pass' : ended ? 'fail' : 'amber'}
                live={!room.state.connected && !ended}
                label={
                  room.state.connected
                    ? t('room.connected')
                    : ended
                      ? t('room.disconnected')
                      : t('room.connecting')
                }
              />
            </div>
          ) : null
        }
      />

      {step === 'precheck' ? (
        <Precheck
          language={interview.language}
          reconnecting={summary.status === 'IN_PROGRESS'}
          starting={starting}
          onStart={() => void start()}
          error={
            ticketError ? <TicketError kind={ticketError} organization={organization} /> : null
          }
        />
      ) : outcome ? (
        <Outcome
          outcome={outcome}
          organization={organization}
          starting={starting}
          ticketError={ticketError}
          checkRecovery={checkRecovery}
          onReconnect={() => void start()}
          onBackToCheck={() => {
            setStep('precheck');
          }}
        />
      ) : (
        <RoomPanel
          state={room.state}
          personaName={personaName}
          muted={room.muted}
          onToggleMute={room.toggleMute}
          onFinish={room.finish}
          micLevel={room.micLevel}
        />
      )}
    </div>
  );
}

function Thanks({
  reason,
  persona,
  technical,
}: {
  reason: 'completed' | 'candidate_finished' | 'time_limit';
  persona: string;
  /** Modo TECHNICAL_INTERVIEW: lo siguiente es la entrevista técnica, disponible ya. */
  technical: boolean;
}) {
  const t = useTranslations('behavioral.thanks');
  const tb = useTranslations('behavioral');
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <MonoLabel className="block text-pass">✓ {t(`label.${reason}`)}</MonoLabel>
        <h1
          ref={titleRef}
          id="candidate-step-title"
          tabIndex={-1}
          className="text-balance font-condensed text-3xl font-semibold leading-tight focus:outline-none sm:text-5xl"
        >
          {t('title')}
        </h1>
        <p className="text-lg text-text-2">{t('body', { persona })}</p>
      </div>
      <ol className="divide-y divide-border border border-border bg-panel">
        <li className="flex items-center justify-between gap-3 px-4 py-4">
          <span>{t('done')}</span>
          <span className="label-mono text-pass">✓</span>
        </li>
        <li className="flex items-center justify-between gap-3 px-4 py-4">
          <span>{technical ? t('nextTechnical') : t('next')}</span>
          <span className={cn('label-mono', technical ? 'text-amber-text' : 'text-text-3')}>
            {technical ? t('available') : t('soon')}
          </span>
        </li>
      </ol>
      <p className="text-sm text-text-3">{technical ? t('closeHintTechnical') : t('closeHint')}</p>
      <div className="flex flex-col gap-3 sm:flex-row">
        {technical ? (
          <Link href={TECHNICAL_PATH} className={buttonVariants({ size: 'lg' })}>
            {t('technicalCta')}
          </Link>
        ) : null}
        <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
          {tb('backHome')}
        </Link>
      </div>
    </div>
  );
}
