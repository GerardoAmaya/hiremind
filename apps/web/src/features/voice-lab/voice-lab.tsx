'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language } from '@hiremind/shared';
import { Button, cn, HudFrame, MonoLabel, SegmentedMeter } from '@hiremind/ui';
import type { LatencySummary } from '@/lib/voice/latency';
import {
  PcmPlayer,
  supportsWebGL,
  TalkingHeadOutput,
  type SpeechOutput,
} from '@/lib/voice/speech-output';
import { VoiceClient, type TranscriptLine, type VoiceStatus } from '@/lib/voice/voice-client';
import { LevelOrb } from './level-orb';

const TARGET_MS = 1000;
const EMPTY_LATENCY: LatencySummary = { count: 0, last: null, p50: null, p95: null };

type AvatarMode = 'checking' | 'loading' | 'avatar' | 'fallback';

const STATUS_LABEL: Record<VoiceStatus, string> = {
  idle: 'En espera',
  connecting: 'Conectando',
  live: 'En vivo',
  ended: 'Finalizada',
  error: 'Error',
};

export function VoiceLab({ wsUrl, avatarUrl }: { wsUrl: string; avatarUrl: string | null }) {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState<Language>('es');
  const [lines, setLines] = useState<readonly TranscriptLine[]>([]);
  const [latency, setLatency] = useState<LatencySummary>(EMPTY_LATENCY);
  const [avatarMode, setAvatarMode] = useState<AvatarMode>('checking');

  const stageRef = useRef<HTMLDivElement>(null);
  const outputRef = useRef<SpeechOutput | null>(null);
  const clientRef = useRef<VoiceClient | null>(null);

  // Carga el avatar 3D si hay WebGL y existe el modelo; si no, modo 2D.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!avatarUrl || !supportsWebGL() || !stageRef.current) {
        if (!cancelled) setAvatarMode('fallback');
        return;
      }
      setAvatarMode('loading');
      try {
        const output = await TalkingHeadOutput.create(stageRef.current, avatarUrl);
        if (cancelled) {
          output.dispose();
          return;
        }
        outputRef.current = output;
        setAvatarMode('avatar');
      } catch (err) {
        console.error('avatar load failed', err);
        if (!cancelled) setAvatarMode('fallback');
      }
    };
    void load();
    return () => {
      cancelled = true;
      clientRef.current?.stop();
      outputRef.current?.dispose();
      outputRef.current = null;
    };
  }, [avatarUrl]);

  const getLevel = useCallback(() => outputRef.current?.level() ?? 0, []);

  const start = async () => {
    setError(null);
    setLines([]);
    setLatency(EMPTY_LATENCY);
    outputRef.current ??= new PcmPlayer();
    const client = new VoiceClient(wsUrl, outputRef.current, {
      onStatus: (next, message) => {
        setStatus(next);
        if (message) setError(message);
      },
      onTranscript: setLines,
      onLatency: setLatency,
    });
    clientRef.current = client;
    await client.start(language);
  };

  const stop = () => {
    clientRef.current?.stop();
    clientRef.current = null;
  };

  const busy = status === 'connecting' || status === 'live';

  return (
    <main className="mx-auto grid min-h-screen max-w-6xl gap-6 px-6 py-10 lg:grid-cols-[1fr_360px]">
      <header className="flex items-center justify-between lg:col-span-2">
        <MonoLabel className="text-amber-text">HireMind // Voice Lab · F0</MonoLabel>
        <StatusPill status={status} />
      </header>

      <section className="flex flex-col gap-4">
        <HudFrame className="relative aspect-[4/3] w-full overflow-hidden">
          <div
            ref={stageRef}
            className={cn('absolute inset-0', avatarMode !== 'avatar' && 'hidden')}
          />
          {avatarMode !== 'avatar' && (
            <div className="absolute inset-0">
              <LevelOrb getLevel={getLevel} active={busy} />
            </div>
          )}
          <div className="absolute inset-x-0 top-0 flex items-center justify-between p-4">
            <MonoLabel className="text-text-2">Lucía · RRHH</MonoLabel>
            <MonoLabel>
              {avatarMode === 'avatar'
                ? 'Avatar 3D'
                : avatarMode === 'fallback'
                  ? 'Modo 2D'
                  : 'Cargando avatar'}
            </MonoLabel>
          </div>
        </HudFrame>

        <div className="flex flex-wrap items-center gap-3">
          <fieldset className="flex border border-border" disabled={busy}>
            <legend className="sr-only">Idioma de la conversación</legend>
            {(['es', 'en'] as const).map((lang) => (
              <label
                key={lang}
                className={cn(
                  'label-mono cursor-pointer px-4 py-2.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
                  language === lang
                    ? 'bg-panel-raised text-foreground'
                    : 'text-text-3 hover:text-text-2',
                )}
              >
                <input
                  type="radio"
                  name="language"
                  value={lang}
                  checked={language === lang}
                  onChange={() => setLanguage(lang)}
                  className="sr-only"
                />
                {lang === 'es' ? 'Español' : 'English'}
              </label>
            ))}
          </fieldset>
          {busy ? (
            <Button variant="danger" size="lg" onClick={stop}>
              Terminar
            </Button>
          ) : (
            <Button
              size="lg"
              onClick={() => void start()}
              disabled={avatarMode === 'checking' || avatarMode === 'loading'}
            >
              Iniciar conversación
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="border-l-2 border-fail pl-3 text-sm text-fail">
            ✗ {error}
          </p>
        )}
        <p className="text-sm text-text-3">
          Habla con normalidad; Lucía responde por voz. La latencia se mide desde que dejas de
          hablar hasta que llega su primer audio.
        </p>
      </section>

      <aside className="flex flex-col gap-4">
        <LatencyPanel latency={latency} />
        <TranscriptPanel lines={lines} />
      </aside>
    </main>
  );
}

function StatusPill({ status }: { status: VoiceStatus }) {
  return (
    <span className="flex items-center gap-2 border border-border px-3 py-1.5" role="status">
      <span
        aria-hidden
        className={cn(
          'size-2 rounded-full',
          status === 'live' && 'animate-pulse bg-pass',
          status === 'connecting' && 'bg-amber',
          status === 'error' && 'bg-fail',
          (status === 'idle' || status === 'ended') && 'bg-text-3',
        )}
      />
      <span className="label-mono text-text-2">{STATUS_LABEL[status]}</span>
    </span>
  );
}

function LatencyPanel({ latency }: { latency: LatencySummary }) {
  const p50 = latency.p50;
  const meets = p50 !== null && p50 <= TARGET_MS;
  return (
    <HudFrame className="space-y-4 p-5">
      <div className="flex items-baseline justify-between">
        <MonoLabel>Latencia de turno</MonoLabel>
        <MonoLabel>n = {latency.count}</MonoLabel>
      </div>
      <p className="font-condensed text-6xl font-semibold tabular-nums">
        {latency.last === null ? '—' : Math.round(latency.last)}
        <span className="ml-1 font-mono text-base text-text-3">ms</span>
      </p>
      <SegmentedMeter
        label="Latencia p50 respecto a 2 segundos"
        value={(p50 ?? 0) / (TARGET_MS * 2)}
        tone={p50 === null ? 'amber' : meets ? 'pass' : 'fail'}
      />
      <dl className="grid grid-cols-2 gap-2 font-mono text-sm">
        <dt className="text-text-3">p50</dt>
        <dd className="text-right tabular-nums">{p50 === null ? '—' : `${Math.round(p50)} ms`}</dd>
        <dt className="text-text-3">p95</dt>
        <dd className="text-right tabular-nums">
          {latency.p95 === null ? '—' : `${Math.round(latency.p95)} ms`}
        </dd>
      </dl>
      {p50 !== null && (
        <p className={cn('label-mono', meets ? 'text-pass' : 'text-fail')}>
          {meets ? '✓ PASS · meta ≤ 1 s' : '✗ FAIL · sobre 1 s'}
        </p>
      )}
    </HudFrame>
  );
}

function TranscriptPanel({ lines }: { lines: readonly TranscriptLine[] }) {
  const reduce = useReducedMotion();
  const endRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [lines]);

  return (
    <HudFrame className="flex min-h-64 flex-1 flex-col p-5">
      <MonoLabel>Subtítulos</MonoLabel>
      <ol aria-live="polite" className="mt-3 max-h-[420px] flex-1 space-y-3 overflow-y-auto pr-1">
        {lines.length === 0 && (
          <li className="text-sm text-text-3">La transcripción aparecerá aquí.</li>
        )}
        <AnimatePresence initial={false}>
          {lines.map((line) => (
            <motion.li
              key={line.id}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-0.5"
            >
              <span
                className={cn(
                  'label-mono',
                  line.speaker === 'candidate' ? 'text-candidate' : 'text-amber-text',
                )}
              >
                {line.speaker === 'candidate' ? 'Tú' : 'Lucía'}
              </span>
              <p className="text-sm text-text-2">{line.text}</p>
            </motion.li>
          ))}
        </AnimatePresence>
        <li ref={endRef} aria-hidden />
      </ol>
    </HudFrame>
  );
}
