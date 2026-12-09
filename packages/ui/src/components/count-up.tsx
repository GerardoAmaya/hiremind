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
  /**
   * "script" (por defecto): cuenta con requestAnimationFrame tras hidratar, desde el valor
   * anterior; sirve para cifras que cambian en el cliente. "css": el número real va en el HTML del
   * servidor y la animación es solo CSS desde el primer pintado (sin "0" antes de hidratar ni
   * dependencia de JS). En modo css se ignoran durationMs y delayMs (los fija base.css) y solo se
   * anima un entero de 0 a 999; fuera de ese rango se pinta estático.
   */
  readonly mode?: 'script' | 'css';
}

// Arranca rápido y frena al llegar: se lee como un instrumento que se estabiliza.
const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

/** Mayor valor que el modo css sabe animar (tres clases de dígito: centenas, decenas, unidades). */
const CSS_MAX = 999;

/**
 * Clases de dígito del modo css (hm-count-h/t/o + dígito, en base.css). Devuelve null si el valor
 * no se puede animar con CSS (negativo, decimal o mayor que 999). Los ceros no llevan clase.
 */
export function countUpDigitClasses(value: number): string | null {
  if (!Number.isInteger(value) || value < 0 || value > CSS_MAX) return null;
  const digits: [string, number][] = [
    ['h', Math.floor(value / 100)],
    ['t', Math.floor(value / 10) % 10],
    ['o', value % 10],
  ];
  return digits
    .filter(([, digit]) => digit > 0)
    .map(([place, digit]) => `hm-count-${place}${String(digit)}`)
    .join(' ');
}

/**
 * Número que cuenta hasta su valor. Los lectores de pantalla solo oyen el valor final; con
 * movimiento reducido se muestra directo. Ver `mode` para elegir entre JS y CSS.
 */
export function CountUp(props: CountUpProps) {
  return props.mode === 'css' ? <CssCountUp {...props} /> : <ScriptCountUp {...props} />;
}

/**
 * Modo css: el valor real como texto (lo que leen los rastreadores y los lectores de pantalla, y
 * lo que reserva el ancho) y encima un contador aria-hidden que base.css anima de 0 al valor. Sin
 * soporte de @property o con movimiento reducido, el CSS deja ver solo el texto real.
 */
function CssCountUp({ value, suffix = '', className }: CountUpProps) {
  const digits = countUpDigitClasses(value);
  if (digits === null) {
    return (
      <span className={cn('tabular-nums', className)}>
        {value}
        {suffix}
      </span>
    );
  }
  return (
    <span className={cn('hm-count tabular-nums', className)}>
      <span className="hm-count-final">
        {value}
        {suffix}
      </span>
      <span aria-hidden className={cn('hm-count-run', digits)}>
        {suffix}
      </span>
    </span>
  );
}

/** Modo script: cuenta desde su valor anterior (0 al montar) hasta el actual. */
function ScriptCountUp({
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
