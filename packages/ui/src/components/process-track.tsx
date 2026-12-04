import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface ProcessStep {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  /** Duración o formato corto, p. ej. "20 min · voz". */
  readonly meta: string;
  readonly icon?: ReactNode;
}

export interface ProcessTrackProps {
  readonly steps: readonly ProcessStep[];
  /** Nombre accesible de la lista. */
  readonly label: string;
  readonly className?: string | undefined;
}

/**
 * Riel estático de un proceso en orden (lista ordenada real: la numeración es información).
 * Sin JS ni estado: se pinta en el servidor y no pesa en el LCP. Cada paso marca su número sobre
 * el riel; el primero queda encendido en ámbar (es lo siguiente que pasa).
 */
export function ProcessTrack({ steps, label, className }: ProcessTrackProps) {
  return (
    <ol aria-label={label} className={cn('hm-process-track relative space-y-0', className)}>
      {steps.map((step, index) => (
        <li
          key={step.id}
          className="relative grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-4 pb-7 last:pb-0"
        >
          <span
            aria-hidden
            className={cn(
              'relative z-10 flex size-9 items-center justify-center border font-mono text-xs tabular-nums',
              index === 0
                ? 'border-amber bg-amber/12 text-amber-text'
                : 'border-control bg-background text-text-2',
            )}
          >
            {step.icon ?? String(index + 1).padStart(2, '0')}
          </span>
          <div className="min-w-0 space-y-1 pt-1">
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="sr-only">{index + 1}. </span>
              <span className="font-condensed text-lg font-medium leading-tight">{step.title}</span>
              <span className="font-mono text-xs text-text-3">{step.meta}</span>
            </p>
            <p className="max-w-[60ch] text-sm text-text-2">{step.detail}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
