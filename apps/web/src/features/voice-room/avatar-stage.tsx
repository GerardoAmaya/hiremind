'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { cn, HudFrame, LevelOrb, MonoLabel, StatusIndicator } from '@hiremind/ui';
import type { SpeechOutput } from '@/lib/voice/speech-output';
import type { InterviewerMode } from '@/lib/voice/room';

type AvatarLoad = 'checking' | 'loading' | 'avatar' | 'fallback';

const MODE_TONE = {
  idle: 'idle',
  listening: 'candidate',
  thinking: 'amber',
  speaking: 'amber',
} as const;

/** Fondo de la sala de voz (SVG propio, ya desenfocado): la entrevistadora se ve en una oficina. */
const AVATAR_BACKDROP = '/backdrops/office.svg';

/**
 * Escenario del entrevistador. Con WebGL y un modelo .glb carga TalkingHead (three se importa de
 * forma diferida); si no, el anillo 2D. El estado (escuchando, pensando, hablando) siempre se
 * muestra también como texto. Deja la salida de voz en `outputRef` para la sesión.
 */
export function AvatarStage({
  avatarUrl,
  personaName,
  roleLabel,
  mode,
  live,
  outputRef,
  overlay,
}: {
  avatarUrl: string | null;
  personaName: string;
  roleLabel: string;
  mode: InterviewerMode;
  live: boolean;
  outputRef: RefObject<SpeechOutput | null>;
  overlay?: ReactNode;
}) {
  const t = useTranslations('behavioral.stage');
  const containerRef = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState<AvatarLoad>('checking');

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const { supportsWebGL, TalkingHeadOutput } = await import('@/lib/voice/speech-output');
      if (!avatarUrl || !supportsWebGL() || !containerRef.current) {
        if (!cancelled) setLoad('fallback');
        return;
      }
      setLoad('loading');
      try {
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const output = await TalkingHeadOutput.create(containerRef.current, avatarUrl, {
          reducedMotion,
        });
        if (cancelled) {
          output.dispose();
          return;
        }
        // Si ya había un reproductor 2D (se empezó antes de que cargara), se queda ese.
        if (outputRef.current) {
          output.dispose();
          setLoad('fallback');
          return;
        }
        outputRef.current = output;
        setLoad('avatar');
      } catch {
        if (!cancelled) setLoad('fallback');
      }
    };
    void run();
    return () => {
      cancelled = true;
      outputRef.current?.dispose();
      outputRef.current = null;
    };
  }, [avatarUrl, outputRef]);

  const getLevel = useCallback(() => outputRef.current?.level() ?? 0, [outputRef]);

  return (
    <HudFrame
      data-theme="dark"
      className="relative aspect-[4/3] w-full overflow-hidden bg-code sm:aspect-[16/10]"
    >
      {/* Fondo de oficina detrás del avatar 3D (el lienzo es transparente). Solo con el avatar: el
          modo 2D y la carga siguen sobre el fondo oscuro, que también queda si la imagen falla. */}
      {load === 'avatar' ? (
        // eslint-disable-next-line @next/next/no-img-element -- SVG estático y decorativo: next/image no aporta nada.
        <img
          src={AVATAR_BACKDROP}
          alt=""
          aria-hidden
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
      <div ref={containerRef} className={cn('absolute inset-0', load !== 'avatar' && 'hidden')} />
      {/* Velo arriba y abajo: el nombre y las etiquetas se leen igual sobre el fondo. */}
      {load === 'avatar' ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-linear-to-b from-code/70 via-transparent to-code/60"
        />
      ) : null}
      {load !== 'avatar' ? (
        <div className="absolute inset-0">
          <LevelOrb
            getLevel={getLevel}
            active={live}
            spin={mode === 'thinking'}
            tone={mode === 'listening' ? 'candidate' : 'amber'}
          />
          <span
            aria-hidden
            className="absolute inset-0 flex items-center justify-center font-condensed text-5xl font-semibold text-text-3"
          >
            {personaName.slice(0, 1).toUpperCase()}
          </span>
        </div>
      ) : null}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 sm:p-4">
        <div className="min-w-0">
          <p className="truncate font-condensed text-lg font-medium leading-tight">{personaName}</p>
          <MonoLabel className="text-text-3">{roleLabel}</MonoLabel>
        </div>
        {overlay}
      </div>

      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-3 sm:p-4">
        <StatusIndicator
          tone={MODE_TONE[mode]}
          live={live && mode !== 'idle'}
          label={t(`mode.${mode}`)}
          className="bg-code/80 px-2 py-1 text-foreground"
        />
        <MonoLabel className="bg-code/80 px-2 py-1 text-text-3">
          {load === 'avatar'
            ? t('avatar3d')
            : load === 'fallback'
              ? t('avatar2d')
              : t('loadingAvatar')}
        </MonoLabel>
      </div>
    </HudFrame>
  );
}
