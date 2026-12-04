'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TechnicalInterviewCandidateStatus } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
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
import { candidateApi, type CandidateHome } from '@/lib/api/candidate';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { technicalApi } from '@/lib/api/technical';
import { CANDIDATE_HOME } from '@/lib/candidate/token';
import { canEnterTechnical, technicalAction, technicalRecovery } from '@/lib/technical/status';
import { safeAvatarPath } from '@/lib/voice/avatar';

type Load =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; interview: CandidateHome; technical: TechnicalInterviewCandidateStatus };

/**
 * Entrevista técnica por voz del candidato (modo TECHNICAL_INTERVIEW): briefing y prueba de equipo
 * -> llamada con el entrevistador técnico -> cierre. Reutiliza la sala de voz de la conductual
 * (gateway, audio, avatar, subtítulos y reconexión). Las preguntas nunca llegan al navegador: el
 * candidato solo sabe cuántas son y cuánto dura.
 */
export function TechnicalRoom({ wsUrl, avatarUrl }: { wsUrl: string; avatarUrl: string | null }) {
  const t = useTranslations('technicalRoom');
  const apiErrorText = useApiErrorText();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<'ready' | 'room'>('ready');
  const {
    room,
    outputRef,
    start: startCall,
    starting,
    ticketError,
    persona,
  } = useVoiceCall({ wsUrl, requestTicket: technicalApi.ticket });

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([candidateApi.current(controller.signal), technicalApi.status(controller.signal)])
      .then(([interview, technical]) => {
        setLoad({ status: 'ready', interview, technical });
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
    (signal: AbortSignal) => technicalApi.status(signal).then(technicalRecovery),
    [],
  );

  if (load.status === 'loading') {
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

  const { interview, technical } = load;
  const organization = interview.organizationName;
  const action = technicalAction(technical);
  const outcome = room.state.outcome;

  if (step === 'ready' && !canEnterTechnical(action) && outcome === null) {
    const key = action === 'locked' || action === 'done' ? action : 'contact';
    return (
      <Message
        label={t('eyebrow')}
        title={t(`blocked.${key}.title`)}
        body={t(`blocked.${key}.body`, { organization })}
        back
      />
    );
  }

  const personaName = persona?.name ?? technical.persona.name;
  const live = room.state.phase === 'live';
  const ended = step === 'room' && outcome !== null;

  if (step === 'room' && outcome?.kind === 'finished') {
    return <Thanks reason={outcome.reason} persona={personaName} />;
  }

  const inCall = step === 'room' && outcome === null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <MonoLabel className="text-amber-text">
          {t('eyebrow')}
          {' // '}
          {step === 'ready' ? t('stepReady') : t('stepRoom')}
        </MonoLabel>
        <MonoLabel className="text-text-3">{organization}</MonoLabel>
      </div>
      <h1 id="candidate-step-title" tabIndex={-1} className="sr-only">
        {step === 'ready' ? t('titleReady') : t('titleRoom', { persona: personaName })}
      </h1>

      <div className="lg:hm-breakout">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start">
          <div className="space-y-4">
            <AvatarStage
              avatarUrl={
                safeAvatarPath(persona?.avatarUrl ?? technical.persona.avatarUrl) ?? avatarUrl
              }
              personaName={personaName}
              roleLabel={t('role')}
              mode={room.state.interviewer}
              live={live}
              outputRef={outputRef}
              overlay={
                step === 'room' ? (
                  <div className="flex flex-col items-end gap-2 bg-code/80 px-2 py-1.5">
                    <CountdownClock
                      seconds={room.state.remainingSeconds}
                      label={t('timeLeft')}
                      warnLabel={t('lastMinute')}
                    />
                    <StatusIndicator
                      tone={room.state.connected ? 'pass' : ended ? 'fail' : 'amber'}
                      live={!room.state.connected && !ended}
                      label={
                        room.state.connected
                          ? t('connected')
                          : ended
                            ? t('disconnected')
                            : t('connecting')
                      }
                    />
                  </div>
                ) : null
              }
            />
            {inCall ? (
              <RoomPanel
                state={room.state}
                personaName={personaName}
                muted={room.muted}
                onToggleMute={room.toggleMute}
                onFinish={room.finish}
                micLevel={room.micLevel}
              />
            ) : null}
          </div>

          {step === 'ready' ? (
            <div className="space-y-8">
              <Briefing
                persona={personaName}
                minutes={technical.targetMinutes}
                questions={technical.questionCount}
                reconnecting={action === 'reconnect'}
                reconnectsLeft={technical.reconnectsLeft}
              />
              <Precheck
                language={interview.language}
                minutes={technical.targetMinutes}
                reconnecting={action === 'reconnect'}
                starting={starting}
                onStart={() => void start()}
                error={
                  ticketError ? (
                    <TicketError kind={ticketError} organization={organization} />
                  ) : null
                }
              />
            </div>
          ) : outcome ? (
            <Outcome
              outcome={outcome}
              organization={organization}
              starting={starting}
              ticketError={ticketError}
              checkRecovery={checkRecovery}
              onReconnect={() => void start()}
              onBackToCheck={() => {
                setStep('ready');
              }}
            />
          ) : (
            <CallNotes questions={technical.questionCount} />
          )}
        </div>
      </div>
    </div>
  );
}

/** Qué va a pasar: con quién habla, cuántas preguntas y cuánto dura. */
function Briefing({
  persona,
  minutes,
  questions,
  reconnecting,
  reconnectsLeft,
}: {
  persona: string;
  minutes: number;
  questions: number;
  reconnecting: boolean;
  reconnectsLeft: number;
}) {
  const t = useTranslations('technicalRoom.briefing');
  return (
    <section aria-labelledby="briefing-title" className="space-y-5">
      <div className="space-y-2">
        <h2 id="briefing-title" className="font-condensed text-3xl font-semibold leading-tight">
          {reconnecting ? t('titleReconnect') : t('title', { minutes })}
        </h2>
        <p className="text-lg text-text-2">
          {reconnecting
            ? t('ledeReconnect', { persona, n: reconnectsLeft })
            : t('lede', { persona, n: questions })}
        </p>
      </div>
      <ol className="hm-stagger grid gap-px border border-border bg-border sm:grid-cols-3">
        {(['questions', 'followUp', 'reasoning'] as const).map((kind, i) => (
          <li key={kind} className="space-y-1 bg-panel px-4 py-3">
            <span className="font-mono text-xs text-amber-text">
              {String(i + 1).padStart(2, '0')}
            </span>
            <p className="font-medium">{t(`kinds.${kind}.title`)}</p>
            <p className="text-sm text-text-2">{t(`kinds.${kind}.body`, { n: questions })}</p>
          </li>
        ))}
      </ol>
      <ul className="space-y-2 text-sm text-text-2">
        <li className="border-l-2 border-amber pl-3">{t('noCode')}</li>
        <li className="border-l-2 border-border pl-3">{t('honest')}</li>
      </ul>
    </section>
  );
}

/** Durante la llamada: recordatorios cortos (las preguntas solo se escuchan, nunca se muestran). */
function CallNotes({ questions }: { questions: number }) {
  const t = useTranslations('technicalRoom.call');
  return (
    <section
      aria-labelledby="call-notes-title"
      className="space-y-4 border border-border bg-panel p-5"
    >
      <MonoLabel className="block text-amber-text">{t('label')}</MonoLabel>
      <h2 id="call-notes-title" className="font-condensed text-2xl font-semibold">
        {t('title', { n: questions })}
      </h2>
      <ul className="space-y-3 text-sm text-text-2">
        {(['think', 'repeat', 'unknown', 'finish'] as const).map((tip) => (
          <li key={tip} className="border-l-2 border-border pl-3">
            {t(`tips.${tip}`)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Thanks({
  reason,
  persona,
}: {
  reason: 'completed' | 'candidate_finished' | 'time_limit';
  persona: string;
}) {
  const t = useTranslations('technicalRoom.thanks');
  const tr = useTranslations('technicalRoom');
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
      <p className="text-sm text-text-3">{t('closeHint')}</p>
      <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
        {tr('backHome')}
      </Link>
    </div>
  );
}
