'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BehavioralRoundSummary, PersonaPublic } from '@hiremind/shared';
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
import { behavioralApi, ticketErrorKind, type TicketErrorKind } from '@/lib/api/behavioral';
import { candidateApi, type CandidateHome } from '@/lib/api/candidate';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { behavioralSummaryOf, canEnterRoom } from '@/lib/candidate/rounds';
import { CANDIDATE_HOME } from '@/lib/candidate/token';
import { recoveryDecision, type RecoveryDecision, type RoomOutcome } from '@/lib/voice/room';
import { PcmPlayer, type SpeechOutput } from '@/lib/voice/speech-output';
import { AvatarStage } from './avatar-stage';
import { Precheck } from './precheck';
import { RoomPanel } from './room-panel';
import { useVoiceRoom } from './use-voice-room';

type Load =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; interview: CandidateHome; summary: BehavioralRoundSummary };

/** Avatar de la persona solo si es un .glb del propio origen (nunca una URL externa). */
function safeAvatarPath(path: string | null | undefined): string | null {
  return path && /^\/[\w\-/.]+\.glb$/.test(path) ? path : null;
}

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
  const [starting, setStarting] = useState(false);
  const [ticketError, setTicketError] = useState<TicketErrorKind | null>(null);
  const [persona, setPersona] = useState<PersonaPublic | null>(null);
  const outputRef = useRef<SpeechOutput | null>(null);
  const room = useVoiceRoom(wsUrl);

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
    setStarting(true);
    setTicketError(null);
    try {
      // Dentro del gesto del usuario: el navegador deja reanudar el audio.
      outputRef.current ??= new PcmPlayer();
      const output = outputRef.current;
      await output.start();
      const ticket = await behavioralApi.ticket();
      setPersona(ticket.persona);
      room.connect(ticket.ticket, output);
      setStep('room');
    } catch (error) {
      const kind = ticketErrorKind(error);
      if (kind === 'session') {
        setLoad({ status: 'invalid' });
        return;
      }
      setTicketError(kind);
    } finally {
      setStarting(false);
    }
  }, [room]);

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
    return <Thanks reason={outcome.reason} persona={personaName} />;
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

function TicketError({ kind, organization }: { kind: TicketErrorKind; organization: string }) {
  const t = useTranslations('behavioral.ticketError');
  return (
    <Notice tone={kind === 'rate_limited' ? 'warn' : 'fail'}>{t(kind, { organization })}</Notice>
  );
}

/** Cierre sin éxito: corte de conexión, cuota agotada o micrófono caído. */
function Outcome({
  outcome,
  organization,
  starting,
  ticketError,
  onReconnect,
  onBackToCheck,
}: {
  outcome: RoomOutcome;
  organization: string;
  starting: boolean;
  ticketError: TicketErrorKind | null;
  onReconnect: () => void;
  onBackToCheck: () => void;
}) {
  const t = useTranslations('behavioral.outcome');
  const [decision, setDecision] = useState<RecoveryDecision | 'checking'>('checking');

  // Tras un corte se pregunta a la API cuántas reconexiones quedan (o si ya cerró la ronda).
  useEffect(() => {
    if (outcome.kind !== 'dropped') return;
    const controller = new AbortController();
    candidateApi
      .current(controller.signal)
      .then((fresh) => {
        setDecision(recoveryDecision(fresh.behavioral ?? null));
      })
      .catch(() => {
        if (!controller.signal.aborted) setDecision(recoveryDecision(null));
      });
    return () => {
      controller.abort();
    };
  }, [outcome]);

  if (outcome.kind === 'quota') {
    return (
      <Panel tone="fail" title={t('quotaTitle')} body={t('quotaBody', { organization })} back />
    );
  }
  if (outcome.kind === 'mic') {
    return (
      <Panel tone="fail" title={t('micTitle')} body={t(`micBody.${outcome.error}`)}>
        <Button onClick={onBackToCheck}>{t('backToCheck')}</Button>
      </Panel>
    );
  }
  if (decision === 'checking') {
    return (
      <p role="status" className="label-mono text-text-3">
        {t('checking')}
      </p>
    );
  }
  if (decision === 'finished') {
    return <Panel tone="pass" title={t('savedTitle')} body={t('savedBody')} back />;
  }
  if (decision === 'contact') {
    return (
      <Panel tone="fail" title={t('contactTitle')} body={t('contactBody', { organization })} back />
    );
  }
  return (
    <Panel
      tone="warn"
      title={t('droppedTitle')}
      body={t(
        `droppedBody.${outcome.reason === 'provider_error' || outcome.reason === 'provider_unavailable' ? 'provider' : 'network'}`,
      )}
    >
      {ticketError ? <TicketError kind={ticketError} organization={organization} /> : null}
      <Button size="lg" onClick={onReconnect} loading={starting} className="w-full sm:w-auto">
        {starting ? t('reconnecting') : t('reconnect')}
      </Button>
    </Panel>
  );
}

function Panel({
  tone,
  title,
  body,
  back = false,
  children,
}: {
  tone: 'pass' | 'warn' | 'fail';
  title: string;
  body: string;
  back?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations('behavioral');
  return (
    <div
      className="space-y-4 border border-border bg-panel p-5"
      role={tone === 'fail' ? 'alert' : 'status'}
    >
      <p className="font-condensed text-2xl font-semibold">{title}</p>
      <p className="text-text-2">{body}</p>
      {children ? <div className="space-y-3">{children}</div> : null}
      {back ? (
        <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
          {t('backHome')}
        </Link>
      ) : null}
    </div>
  );
}

function Thanks({
  reason,
  persona,
}: {
  reason: 'completed' | 'candidate_finished' | 'time_limit';
  persona: string;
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
          <span>{t('next')}</span>
          <span className="label-mono text-text-3">{t('soon')}</span>
        </li>
      </ol>
      <p className="text-sm text-text-3">{t('closeHint')}</p>
      <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
        {tb('backHome')}
      </Link>
    </div>
  );
}

function Message({
  label,
  title,
  body,
  back = false,
}: {
  label: string;
  title: string;
  body: string;
  back?: boolean;
}) {
  const t = useTranslations('behavioral');
  return (
    <div className="space-y-5">
      <MonoLabel className="block text-amber-text">{label}</MonoLabel>
      <h1 className="font-condensed text-3xl font-semibold sm:text-4xl">{title}</h1>
      <p className="text-text-2">{body}</p>
      {back ? (
        <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
          {t('backHome')}
        </Link>
      ) : null}
    </div>
  );
}
