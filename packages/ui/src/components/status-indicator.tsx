import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

const tones = {
  amber: 'bg-amber',
  candidate: 'bg-candidate',
  pass: 'bg-pass',
  fail: 'bg-fail',
  idle: 'bg-text-3',
} as const;

export interface StatusIndicatorProps extends HTMLAttributes<HTMLSpanElement> {
  readonly tone?: keyof typeof tones;
  /** Late (pulso) mientras el estado está vivo. Se apaga con prefers-reduced-motion. */
  readonly live?: boolean;
  /** Texto del estado: obligatorio, el color no comunica solo. */
  readonly label: string;
}

/** Testigo cuadrado tipo panel de control con su etiqueta. */
export function StatusIndicator({
  tone = 'pass',
  live = false,
  label,
  className,
  ...props
}: StatusIndicatorProps) {
  return (
    <span className={cn('label-mono inline-flex items-center gap-2', className)} {...props}>
      <span aria-hidden className="relative inline-flex size-2">
        {live ? (
          <span className={cn('absolute inset-0 animate-hm-ping opacity-60', tones[tone])} />
        ) : null}
        <span className={cn('relative size-2', tones[tone])} />
      </span>
      {label}
    </span>
  );
}
