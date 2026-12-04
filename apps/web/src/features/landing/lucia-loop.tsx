'use client';

import { useState } from 'react';
import { AvatarLoop, cn, HudFrame, SignalBars } from '@hiremind/ui';

/**
 * Lucía (la entrevistadora 3D) pregrabada: video de 10 s que alterna hablar y escuchar, renderizado
 * con TalkingHead a partir de public/avatars/lucia.glb. Así la landing no carga three.js ni el
 * modelo de 13.8 MB.
 */
const LUCIA = {
  webm: '/landing/lucia-talking.webm',
  mp4: '/landing/lucia-talking.mp4',
  poster: '/landing/lucia-poster.webp',
  size: 320,
} as const;
/** Tramo del bucle (s) en el que mueve la boca; el resto asiente mientras escucha. */
export const SPEAKING = [[0.3, 6.1]] as const;

/**
 * Avatar en video dentro del marco con esquinas (HUD) + barras de voz que solo se mueven mientras
 * ella habla. `frameClassName` fija el ancho del marco; el video lo llena en cuadrado.
 */
export function LuciaLoop({
  bars,
  className,
  frameClassName,
  onTime,
}: {
  bars: number;
  className?: string;
  frameClassName?: string;
  /** Tiempo del bucle (s) por cuadro, o null si no se reproduce (ver AvatarLoop). */
  onTime?: (seconds: number | null) => void;
}) {
  const [speaking, setSpeaking] = useState(false);
  return (
    <div className={cn('flex flex-col items-center gap-3', className)}>
      <HudFrame className={cn('p-0', frameClassName)}>
        <AvatarLoop
          {...LUCIA}
          speaking={SPEAKING}
          onSpeakingChange={setSpeaking}
          onTime={onTime}
          className="h-auto w-full"
        />
      </HudFrame>
      <SignalBars tone="amber" bars={bars} active={speaking} />
    </div>
  );
}
