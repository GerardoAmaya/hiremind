'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BEHAVIORAL_TARGET_MINUTES, type Language } from '@hiremind/shared';
import { Button, CheckRow, SegmentedMeter, type CheckStatus } from '@hiremind/ui';
import {
  browserSupportGaps,
  micErrorKind,
  type MicErrorKind,
  type SupportGap,
} from '@/lib/voice/mic-check';
import { openLevelProbe, playSpeakerTest, type LevelProbe } from '@/lib/voice/microphone';
import { useLevel } from './use-level';

/** Nivel a partir del cual damos por escuchada la voz del candidato. */
const HEARD_LEVEL = 0.08;

type MicState =
  | { status: 'idle' }
  | { status: 'asking' }
  | { status: 'open' }
  | { status: 'error'; kind: MicErrorKind };

/**
 * Paso 1 de una llamada de voz (conductual o defensa): navegador compatible, permiso de micrófono con medidor en vivo, prueba de
 * altavoz y consejos. "Empezar" se habilita con navegador y micrófono listos.
 */
export function Precheck({
  language,
  minutes = BEHAVIORAL_TARGET_MINUTES,
  reconnecting,
  starting,
  error,
  onStart,
}: {
  language: Language;
  /** Duración objetivo que se anuncia (la conductual por defecto; la defensa pasa la suya). */
  minutes?: number;
  reconnecting: boolean;
  starting: boolean;
  error: ReactNode;
  onStart: () => void;
}) {
  const t = useTranslations('behavioral.precheck');
  // Solo se pinta en el cliente (tras cargar la entrevista): window existe.
  const [gaps] = useState<SupportGap[] | null>(() =>
    typeof window === 'undefined' ? null : browserSupportGaps(window),
  );
  const [mic, setMic] = useState<MicState>({ status: 'idle' });
  const [speaker, setSpeaker] = useState<'idle' | 'playing' | 'played'>('idle');
  const probeRef = useRef<LevelProbe | null>(null);

  useEffect(() => {
    return () => {
      probeRef.current?.stop();
      probeRef.current = null;
    };
  }, []);

  const getLevel = useCallback(() => probeRef.current?.level() ?? 0, []);
  const { level, peak } = useLevel(getLevel, mic.status === 'open');
  const heard = peak >= HEARD_LEVEL;

  const testMic = async () => {
    probeRef.current?.stop();
    probeRef.current = null;
    setMic({ status: 'asking' });
    try {
      probeRef.current = await openLevelProbe();
      setMic({ status: 'open' });
    } catch (e) {
      setMic({ status: 'error', kind: micErrorKind(e) });
    }
  };

  const testSpeaker = async () => {
    setSpeaker('playing');
    try {
      await playSpeakerTest();
    } finally {
      setSpeaker('played');
    }
  };

  const start = () => {
    // La sala abre su propia captura: se suelta la de la prueba.
    probeRef.current?.stop();
    probeRef.current = null;
    onStart();
  };

  const supported = gaps !== null && gaps.length === 0;
  const micReady = mic.status === 'open';
  const supportStatus: CheckStatus = gaps === null ? 'running' : supported ? 'ok' : 'fail';
  const micStatus: CheckStatus =
    mic.status === 'open'
      ? heard
        ? 'ok'
        : 'warn'
      : mic.status === 'error'
        ? 'fail'
        : mic.status === 'asking'
          ? 'running'
          : 'pending';

  return (
    <section aria-labelledby="precheck-title" className="space-y-6">
      <div className="space-y-2">
        <h2 id="precheck-title" className="font-condensed text-2xl font-semibold sm:text-3xl">
          {t('title')}
        </h2>
        <p className="text-text-2">
          {t('lede', { minutes, language: t(`languages.${language}`) })}
        </p>
      </div>

      <div className="divide-y divide-border border border-border bg-panel">
        <CheckRow
          status={supportStatus}
          statusLabel={t(`status.${supportStatus}`)}
          title={t('browser.title')}
        >
          {gaps === null
            ? t('browser.checking')
            : supported
              ? t('browser.ok')
              : gaps.map((gap) => <p key={gap}>{t(`browser.gaps.${gap}`)}</p>)}
        </CheckRow>

        <CheckRow
          status={micStatus}
          statusLabel={t(`status.${micStatus}`)}
          title={t('mic.title')}
          action={
            mic.status === 'open' ? null : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void testMic()}
                loading={mic.status === 'asking'}
                disabled={!supported}
              >
                {mic.status === 'error' ? t('mic.retry') : t('mic.allow')}
              </Button>
            )
          }
        >
          {mic.status === 'error' ? (
            <p className="text-fail">{t(`mic.errors.${mic.kind}`)}</p>
          ) : mic.status === 'open' ? (
            <div className="space-y-2">
              <p>{heard ? t('mic.heard') : t('mic.speak')}</p>
              <SegmentedMeter label={t('mic.meter')} value={level} tone="candidate" segments={24} />
            </div>
          ) : (
            <p>{t('mic.body')}</p>
          )}
        </CheckRow>

        <CheckRow
          status={speaker === 'played' ? 'ok' : speaker === 'playing' ? 'running' : 'pending'}
          statusLabel={t(
            `status.${speaker === 'played' ? 'ok' : speaker === 'playing' ? 'running' : 'pending'}`,
          )}
          title={t('speaker.title')}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void testSpeaker()}
              loading={speaker === 'playing'}
            >
              {speaker === 'played' ? t('speaker.again') : t('speaker.play')}
            </Button>
          }
        >
          <p>{speaker === 'played' ? t('speaker.played') : t('speaker.body')}</p>
        </CheckRow>
      </div>

      <ul className="grid grid-cols-1 gap-3 text-sm text-text-2 sm:grid-cols-2">
        {(['headphones', 'quiet', 'captions', 'finish'] as const).map((tip) => (
          <li key={tip} className="border-l-2 border-border pl-3">
            <span className="block font-medium text-foreground">{t(`tips.${tip}.title`)}</span>
            {t(`tips.${tip}.body`)}
          </li>
        ))}
      </ul>

      {error}

      <div className="flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-text-3">
          {micReady ? (reconnecting ? t('readyReconnect') : t('ready')) : t('notReady')}
        </p>
        <Button
          size="lg"
          onClick={start}
          disabled={!supported || !micReady}
          loading={starting}
          className="w-full sm:w-auto"
        >
          {starting ? t('starting') : reconnecting ? t('reconnect') : t('start')}
        </Button>
      </div>
    </section>
  );
}
