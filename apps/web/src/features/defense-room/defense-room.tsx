'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { DefenseCandidateStatus, ServerMessage } from '@hiremind/shared';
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
import { defenseApi } from '@/lib/api/defense';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { CANDIDATE_HOME } from '@/lib/candidate/token';
import { canEnterDefense, defenseAction, defenseRecovery } from '@/lib/defense/status';
import { initialViewerState, viewerReducer } from '@/lib/defense/viewer';
import { safeAvatarPath } from '@/lib/voice/avatar';
import { DefenseWorkspace, type SnapshotLoad } from './defense-workspace';

type Load =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; interview: CandidateHome; defense: DefenseCandidateStatus };

/** Mientras se arma el banco, el estado se vuelve a pedir cada tanto. */
const PREPARING_POLL_MS = 5_000;
/** El snapshot exige la sesión ACTIVE: tras `ready` puede tardar un instante en estarlo. */
const SNAPSHOT_RETRIES = 3;
const SNAPSHOT_RETRY_MS = 1_500;

/**
 * Defensa por voz del candidato (F6): pantalla de preparación -> llamada con el entrevistador y
 * su propio código (o su entrega) al lado -> cierre. La llamada reutiliza la sala de voz de la
 * ronda conductual (gateway, audio, avatar, subtítulos y reconexión); lo propio de la defensa es
 * el panel de la derecha, que sigue los `show_code` / `show_evidence` del entrevistador.
 */
export function DefenseRoom({
  wsUrl,
  avatarUrl,
  nonce,
}: {
  wsUrl: string;
  avatarUrl: string | null;
  /** Nonce de la CSP de esta respuesta (CodeMirror lo usa para sus estilos). */
  nonce: string;
}) {
  const t = useTranslations('defense');
  const apiErrorText = useApiErrorText();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<'ready' | 'room'>('ready');
  const [viewer, dispatchViewer] = useReducer(viewerReducer, initialViewerState);
  const [snapshotLoad, setSnapshotLoad] = useState<SnapshotLoad>('idle');
  const [snapshotAttempt, setSnapshotAttempt] = useState(0);

  const onServerMessage = useCallback((message: ServerMessage) => {
    if (message.type === 'show_code' || message.type === 'show_evidence') {
      dispatchViewer({ type: 'message', message });
    }
  }, []);
  const {
    room,
    outputRef,
    start: startCall,
    starting,
    ticketError,
    persona,
  } = useVoiceCall({
    wsUrl,
    requestTicket: defenseApi.ticket,
    onServerMessage,
  });

  // Entrevista (empresa, idioma) y estado de la defensa.
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([candidateApi.current(controller.signal), defenseApi.status(controller.signal)])
      .then(([interview, defense]) => {
        setLoad({ status: 'ready', interview, defense });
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

  // Banco en preparación: se sondea el estado hasta que cambie.
  const preparing = load.status === 'ready' && load.defense.state === 'PREPARING';
  useEffect(() => {
    if (!preparing) return;
    const controller = new AbortController();
    const id = window.setInterval(() => {
      if (document.hidden) return;
      defenseApi
        .status(controller.signal)
        .then((defense) => {
          setLoad((prev) => (prev.status === 'ready' ? { ...prev, defense } : prev));
        })
        .catch(() => {
          // Se reintenta en el siguiente ciclo.
        });
    }, PREPARING_POLL_MS);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [preparing]);

  // Con la llamada en vivo se pide el snapshot (solo existe con la sesión de voz ACTIVE).
  const live = room.state.phase === 'live';
  const hasSnapshot = viewer.snapshot !== null;
  useEffect(() => {
    if (!live || hasSnapshot) return;
    const controller = new AbortController();
    let timer = 0;
    let tries = 0;
    const fetchOnce = () => {
      setSnapshotLoad('loading');
      defenseApi
        .snapshot(controller.signal)
        .then((snapshot) => {
          dispatchViewer({ type: 'snapshot', snapshot });
          setSnapshotLoad('idle');
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          tries += 1;
          if (isApiError(error) && error.code === 'conflict' && tries < SNAPSHOT_RETRIES) {
            timer = window.setTimeout(fetchOnce, SNAPSHOT_RETRY_MS);
            return;
          }
          setSnapshotLoad('error');
        });
    };
    fetchOnce();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [live, hasSnapshot, snapshotAttempt]);

  const start = useCallback(async () => {
    const result = await startCall();
    if (result === 'session') setLoad({ status: 'invalid' });
    else if (result === 'started') setStep('room');
  }, [startCall]);

  const checkRecovery = useCallback(
    (signal: AbortSignal) => defenseApi.status(signal).then(defenseRecovery),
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

  const { interview, defense } = load;
  const organization = interview.organizationName;
  const action = defenseAction(defense);
  const outcome = room.state.outcome;

  // Fuera de la sala, solo se entra si hay algo que empezar o retomar.
  if (step === 'ready' && !canEnterDefense(action) && outcome === null) {
    const key =
      action === 'preparing' || action === 'locked' || action === 'unavailable' || action === 'done'
        ? action
        : 'contact';
    return (
      <Message
        label={t('eyebrow')}
        title={t(`blocked.${key}.title`)}
        body={t(`blocked.${key}.body`, { organization })}
        back
      />
    );
  }

  const personaName = persona?.name ?? defense.persona.name;
  const roleLabel = t(`persona.${defense.personaKind}`);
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
                safeAvatarPath(persona?.avatarUrl ?? defense.persona.avatarUrl) ?? avatarUrl
              }
              personaName={personaName}
              roleLabel={roleLabel}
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
                roleLabel={roleLabel}
                minutes={defense.targetMinutes}
                mode={defense.mode ?? 'code'}
                reconnecting={action === 'reconnect'}
                reconnectsLeft={defense.reconnectsLeft}
              />
              <Precheck
                language={interview.language}
                minutes={defense.targetMinutes}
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
            <DefenseWorkspace
              viewer={viewer}
              load={snapshotLoad}
              nonce={nonce}
              onBrowse={(target) => {
                dispatchViewer({ type: 'browse', target });
              }}
              onBack={() => {
                dispatchViewer({ type: 'back' });
              }}
              onRetry={() => {
                setSnapshotLoad('loading');
                setSnapshotAttempt((n) => n + 1);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** Qué va a pasar: con quién habla, cuánto dura y qué verá en pantalla. */
function Briefing({
  persona,
  roleLabel,
  minutes,
  mode,
  reconnecting,
  reconnectsLeft,
}: {
  persona: string;
  roleLabel: string;
  minutes: number;
  mode: 'code' | 'evidence';
  reconnecting: boolean;
  reconnectsLeft: number;
}) {
  const t = useTranslations('defense.briefing');
  return (
    <section aria-labelledby="briefing-title" className="space-y-5">
      <div className="space-y-2">
        <h2 id="briefing-title" className="font-condensed text-3xl font-semibold leading-tight">
          {reconnecting ? t('titleReconnect') : t('title', { minutes })}
        </h2>
        <p className="text-lg text-text-2">
          {reconnecting
            ? t('ledeReconnect', { persona, n: reconnectsLeft })
            : t('lede', { persona, role: roleLabel })}
        </p>
      </div>
      <ol className="hm-stagger grid gap-px border border-border bg-border sm:grid-cols-3">
        {(['decision', 'scenario', 'missing'] as const).map((kind, i) => (
          <li key={kind} className="space-y-1 bg-panel px-4 py-3">
            <span className="font-mono text-xs text-amber-text">
              {String(i + 1).padStart(2, '0')}
            </span>
            <p className="font-medium">{t(`kinds.${kind}.title`)}</p>
            <p className="text-sm text-text-2">{t(`kinds.${kind}.body`)}</p>
          </li>
        ))}
      </ol>
      <ul className="space-y-2 text-sm text-text-2">
        <li className="border-l-2 border-amber pl-3">{t(`screen.${mode}`)}</li>
        <li className="border-l-2 border-border pl-3">{t('honest')}</li>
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
  const t = useTranslations('defense.thanks');
  const td = useTranslations('defense');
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
        {td('backHome')}
      </Link>
    </div>
  );
}
