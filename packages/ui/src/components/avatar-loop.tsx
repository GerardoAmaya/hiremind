'use client';

import { useEffect, useRef } from 'react';
import { cn } from '../cn';
import { usePrefersReducedMotion } from './use-reduced-motion';

export interface AvatarLoopProps {
  /** Video en bucle (VP9) y su respaldo H.264 para Safari. Rutas del propio origen. */
  readonly webm: string;
  readonly mp4: string;
  /** Primer cuadro: se ve antes de cargar, fuera de pantalla y con prefers-reduced-motion. */
  readonly poster: string;
  /** Tamaño intrínseco en px (cuadrado): reserva el espacio y evita saltos de layout (CLS). */
  readonly size: number;
  /** Tramos del bucle, en segundos, en los que el avatar habla (p. ej. para animar las barras). */
  readonly speaking?: readonly (readonly [number, number])[];
  readonly onSpeakingChange?: (speaking: boolean) => void;
  /**
   * Tiempo del bucle (s) en cada cuadro mientras se reproduce; `null` cuando no corre (póster,
   * pausa o movimiento reducido). Sirve para sincronizar subtítulos con la boca.
   */
  readonly onTime?: ((seconds: number | null) => void) | undefined;
  readonly className?: string | undefined;
}

/**
 * Avatar pregrabado en video: el "avatar que habla" de la landing sin cargar WebGL ni el modelo
 * 3D. Decorativo (aria-hidden): lo que dice va siempre en texto al lado. Solo descarga y reproduce
 * mientras está a la vista; con prefers-reduced-motion se queda en el póster.
 */
export function AvatarLoop({
  webm,
  mp4,
  poster,
  size,
  speaking,
  onSpeakingChange,
  onTime,
  className,
}: AvatarLoopProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const reduce = usePrefersReducedMotion();
  // Refs para no reiniciar el observer cuando cambian los tramos o el callback.
  const speakingRef = useRef(speaking);
  const onChangeRef = useRef(onSpeakingChange);
  const onTimeRef = useRef(onTime);
  useEffect(() => {
    speakingRef.current = speaking;
    onChangeRef.current = onSpeakingChange;
    onTimeRef.current = onTime;
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // React no siempre refleja `muted` como atributo: se fija aquí para que el autoplay sea válido.
    video.muted = true;
    let last = false;
    const report = (value: boolean) => {
      if (value === last) return;
      last = value;
      onChangeRef.current?.(value);
    };
    const onTime = () => {
      const t = video.currentTime;
      report(
        !video.paused && (speakingRef.current ?? []).some(([from, to]) => t >= from && t < to),
      );
    };
    // Reloj por cuadro (timeupdate llega ~4 veces por segundo: muy poco para seguir palabras).
    let frame = 0;
    const tick = () => {
      onTimeRef.current?.(video.currentTime);
      frame = requestAnimationFrame(tick);
    };
    const onPlaying = () => {
      cancelAnimationFrame(frame);
      if (onTimeRef.current) frame = requestAnimationFrame(tick);
    };
    const onPause = () => {
      cancelAnimationFrame(frame);
      onTimeRef.current?.(null);
      report(false);
    };
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);

    let observer: IntersectionObserver | undefined;
    if (reduce) {
      video.pause();
    } else if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) {
            // play() puede rechazarse (ahorro de datos, política del navegador): queda el póster.
            video.play().catch(() => {
              report(false);
            });
          } else {
            video.pause();
          }
        },
        { threshold: 0.25 },
      );
      observer.observe(video);
    }

    return () => {
      observer?.disconnect();
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      cancelAnimationFrame(frame);
      video.pause();
      onTimeRef.current?.(null);
      report(false);
    };
  }, [reduce]);

  return (
    <video
      ref={videoRef}
      aria-hidden
      tabIndex={-1}
      muted
      loop
      playsInline
      disablePictureInPicture
      disableRemotePlayback
      preload="none"
      poster={poster}
      width={size}
      height={size}
      className={cn('block aspect-square bg-code object-cover', className)}
    >
      <source src={webm} type="video/webm" />
      <source src={mp4} type="video/mp4" />
    </video>
  );
}
