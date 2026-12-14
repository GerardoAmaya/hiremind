'use client';

import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import type { SignedUrl, TranscriptSegment } from '@hiremind/shared';
import {
  Button,
  cn,
  ConversationStrip,
  formatClock,
  MonoLabel,
  Notice,
  SpeakerLine,
  type StripMarker,
  usePrefersReducedMotion,
} from '@hiremind/ui';
import { isSignedUrlFresh } from '@/lib/behavioral/detail';
import { activeSegmentIndex } from '@/lib/behavioral/transcript-sync';

export interface PlayerHandle {
  /** Salta a ese segundo de la ronda y, si hay grabación, reproduce desde ahí. */
  seek(seconds: number): void;
  /** Evidencia del informe: salta a ese segundo y lleva el foco al segmento citado. */
  reveal(segmentIndex: number, seconds: number): void;
}

const RATES = [1, 1.25, 1.5] as const;

/**
 * Grabación + transcripción sincronizada (la usan la ronda conductual y la defensa). La URL firmada (5 min) se pide al dar play o al saltar,
 * y se renueva si está por vencer o si el audio falla por URL vencida. Sin grabación, la línea de
 * tiempo y la transcripción siguen funcionando como navegación.
 */
export function RecordingPlayer({
  loadRecording,
  hasRecording,
  durationMs,
  segments,
  personaName,
  candidateName,
  markers,
  fillViewport = false,
  ref,
}: {
  /** Pide la URL firmada de la grabación de ESTA ronda (conductual o defensa). */
  loadRecording: () => Promise<SignedUrl>;
  hasRecording: boolean;
  durationMs: number;
  segments: readonly TranscriptSegment[];
  personaName: string;
  candidateName: string;
  markers: readonly StripMarker[];
  /** En pantallas anchas la transcripción ocupa el alto de la ventana (columna fija al hacer scroll). */
  fillViewport?: boolean;
  ref?: Ref<PlayerHandle>;
}) {
  const t = useTranslations('interviewDetail.player');
  const reduce = usePrefersReducedMotion();
  const audioRef = useRef<HTMLAudioElement>(null);
  const signedRef = useRef<SignedUrl | null>(null);
  const retriedRef = useRef(false);
  const segmentRefs = useRef(new Map<number, HTMLElement>());
  const [positionMs, setPositionMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rate, setRate] = useState<(typeof RATES)[number]>(1);

  const totalMs = Math.max(durationMs, segments.at(-1)?.endMs ?? 0, 1);
  const active = activeSegmentIndex(segments, positionMs);

  /** Garantiza una URL firmada vigente en el <audio>, conservando la posición. */
  const ensureSource = useCallback(async (): Promise<HTMLAudioElement | null> => {
    const audio = audioRef.current;
    if (!audio || !hasRecording) return null;
    if (isSignedUrlFresh(signedRef.current) && audio.src) return audio;
    setLoadingUrl(true);
    try {
      const signed = await loadRecording();
      const at = audio.currentTime;
      signedRef.current = signed;
      audio.src = signed.url;
      audio.playbackRate = rate;
      if (at > 0) audio.currentTime = at;
      setFailed(false);
      return audio;
    } catch {
      setFailed(true);
      return null;
    } finally {
      setLoadingUrl(false);
    }
  }, [hasRecording, loadRecording, rate]);

  const play = useCallback(async () => {
    const audio = await ensureSource();
    if (!audio) return;
    try {
      await audio.play();
    } catch {
      // Autoplay bloqueado o fuente inválida: lo maneja el evento error.
    }
  }, [ensureSource]);

  const seek = useCallback(
    (seconds: number, autoplay = true) => {
      const ms = Math.max(0, Math.min(totalMs, seconds * 1000));
      setPositionMs(ms);
      const audio = audioRef.current;
      if (!audio || !hasRecording) return;
      audio.currentTime = ms / 1000;
      if (autoplay) void play();
    },
    [hasRecording, play, totalMs],
  );

  useImperativeHandle(
    ref,
    () => ({
      seek: (seconds: number) => {
        seek(seconds);
        // Lleva a la vista el segmento citado.
        const index = activeSegmentIndex(segments, seconds * 1000);
        const segment = segments[index];
        if (segment) segmentRefs.current.get(segment.index)?.scrollIntoView({ block: 'nearest' });
      },
      reveal: (segmentIndex: number, seconds: number) => {
        seek(seconds);
        const byIndex = segmentRefs.current.get(segmentIndex);
        const fallback = segments[activeSegmentIndex(segments, seconds * 1000)];
        const node = byIndex ?? (fallback ? segmentRefs.current.get(fallback.index) : undefined);
        if (!node) return;
        node.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
        (node.querySelector('button') ?? node).focus({ preventScroll: true });
      },
    }),
    [seek, segments, reduce],
  );

  // Mantiene visible el segmento activo mientras suena.
  useEffect(() => {
    if (!playing) return;
    const segment = segments[active];
    if (segment) segmentRefs.current.get(segment.index)?.scrollIntoView({ block: 'nearest' });
  }, [active, playing, segments]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate]);

  const onAudioError = async () => {
    // Lo más probable: la URL firmada venció. Se renueva una vez y se retoma.
    if (retriedRef.current) {
      setFailed(true);
      setPlaying(false);
      return;
    }
    retriedRef.current = true;
    signedRef.current = null;
    const wasPlaying = playing;
    const audio = await ensureSource();
    if (audio && wasPlaying) void audio.play().catch(() => undefined);
  };

  const strip = useMemo(
    () => segments.map((s) => ({ startMs: s.startMs, endMs: s.endMs, speaker: s.speaker })),
    [segments],
  );

  return (
    <div className="space-y-4">
      <div className="space-y-3 border border-border bg-panel p-4">
        {/* El reproductor nativo queda oculto: los controles propios son accesibles por teclado. */}
        <audio
          ref={audioRef}
          preload="none"
          className="hidden"
          onTimeUpdate={(e) => {
            setPositionMs(e.currentTarget.currentTime * 1000);
          }}
          onPlay={() => {
            setPlaying(true);
            retriedRef.current = false;
          }}
          onPause={() => {
            setPlaying(false);
          }}
          onEnded={() => {
            setPlaying(false);
          }}
          onError={() => void onAudioError()}
        />
        <div className="flex flex-wrap items-center gap-3">
          {hasRecording ? (
            <Button
              size="sm"
              onClick={() => {
                if (playing) audioRef.current?.pause();
                else void play();
              }}
              loading={loadingUrl}
              aria-label={playing ? t('pause') : t('play')}
            >
              {playing ? t('pause') : t('play')}
            </Button>
          ) : (
            <MonoLabel className="text-text-3">{t('noRecording')}</MonoLabel>
          )}
          <span className="font-mono text-sm tabular-nums">
            {formatClock(positionMs / 1000)}
            <span className="text-text-3"> / {formatClock(totalMs / 1000)}</span>
          </span>
          {hasRecording ? (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              aria-label={t('rate', { rate })}
              onClick={() => {
                setRate((r) => RATES[(RATES.indexOf(r) + 1) % RATES.length] ?? 1);
              }}
            >
              {rate}×
            </Button>
          ) : null}
        </div>
        <ConversationStrip
          segments={strip}
          durationMs={totalMs}
          positionMs={positionMs}
          markers={markers}
          label={t('timeline')}
          onSeek={(ms) => {
            seek(ms / 1000, playing);
          }}
        />
        <div className="flex flex-wrap gap-4 text-xs text-text-3">
          <span className="flex items-center gap-2">
            <span aria-hidden className="inline-block h-2 w-4 bg-amber-mark" /> {personaName}
          </span>
          <span className="flex items-center gap-2">
            <span aria-hidden className="inline-block h-2 w-4 bg-candidate/80" /> {candidateName}
          </span>
          <span className="flex items-center gap-2">
            <span aria-hidden className="inline-block h-1 w-1 bg-foreground" /> {t('evidenceMark')}
          </span>
        </div>
        {failed ? <Notice tone="fail">{t('failed')}</Notice> : null}
      </div>

      <div className="border border-border bg-panel">
        <div className="flex items-center justify-between border-b border-border px-4 py-2">
          <MonoLabel>{t('transcript')}</MonoLabel>
          <MonoLabel className="text-text-3">{t('segments', { n: segments.length })}</MonoLabel>
        </div>
        {segments.length === 0 ? (
          <p className="px-4 py-6 text-sm text-text-3">{t('emptyTranscript')}</p>
        ) : (
          <ol
            className={cn(
              'max-h-[32rem] overflow-y-auto py-1',
              fillViewport && 'lg:max-h-[max(18rem,calc(100dvh-21rem))]',
            )}
            aria-label={t('transcript')}
          >
            {segments.map((segment, i) => (
              <li
                key={segment.index}
                ref={(node) => {
                  if (node) segmentRefs.current.set(segment.index, node);
                  else segmentRefs.current.delete(segment.index);
                }}
              >
                <SpeakerLine
                  speaker={segment.speaker}
                  name={segment.speaker === 'candidate' ? candidateName : personaName}
                  time={formatClock(segment.startMs / 1000)}
                  active={i === active}
                  onSelect={() => {
                    seek(segment.startMs / 1000);
                  }}
                  className="text-sm"
                >
                  {segment.text}
                </SpeakerLine>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
