'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '../cn';
import { usePrefersReducedMotion } from './use-reduced-motion';

export interface CountUpProps {
  readonly value: number;
  /** Duración del conteo en milisegundos. */
  readonly durationMs?: number;
  /** Espera antes de empezar a contar (para sincronizarlo con otra animación). */
  readonly delayMs?: number;
  /** Texto pegado al número, p. ej. "%". */
  readonly suffix?: string;
  readonly className?: string;
}

// Arranca rápido y frena al llegar: se lee como un instrumento que se estabiliza.
const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

/**
 * Número que cuenta desde su valor anterior (0 al montar) hasta el actual. Los lectores de
 * pantalla solo oyen el valor final; con movimiento reducido se muestra directo.
 */
export function CountUp({
  value,
  durationMs = 700,
  delayMs = 0,
  suffix = '',
  className,
}: CountUpProps) {
  const reduce = usePrefersReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const from = useRef(reduce ? value : 0);

  useEffect(() => {
    if (reduce || typeof window.requestAnimationFrame !== 'function') {
      from.current = value;
      setShown(value);
      return;
    }
    const start = from.current;
    let begin: number | undefined;
    let frame = window.requestAnimationFrame(function tick(now) {
      begin ??= now + delayMs;
      const t = Math.min(1, Math.max(0, (now - begin) / durationMs));
      const next = Math.round(start + (value - start) * easeOutCubic(t));
      from.current = next;
      setShown(next);
      if (t < 1) frame = window.requestAnimationFrame(tick);
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [value, durationMs, delayMs, reduce]);

  return (
    <span className={cn('tabular-nums', className)}>
      <span aria-hidden>
        {shown}
        {suffix}
      </span>
      <span className="sr-only">
        {value}
        {suffix}
      </span>
    </span>
  );
}
