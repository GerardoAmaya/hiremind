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
  /**
   * 'vertical' (por defecto): riel a la izquierda, compacto como una hoja de ruta. 'horizontal':
   * desde lg, los nodos van sobre una línea fina de izquierda a derecha (número arriba, título y
   * duración debajo); por debajo de lg vuelve al riel vertical.
   */
  readonly orientation?: 'vertical' | 'horizontal' | undefined;
  /**
   * La línea se dibuja y los nodos se encienden en orden al llegar a la vista (data-reveal="track",
   * lo arma ScrollReveal; con movimiento reducido queda dibujada). En vertical, además, cada paso
   * entra después del anterior.
   */
  readonly reveal?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Riel de un proceso en orden (lista ordenada real: la numeración es información). Sin JS ni
 * estado: se pinta en el servidor y no pesa en el LCP. Cada paso marca su número sobre el riel; el
 * primero queda encendido en ámbar (es lo siguiente que pasa). En vertical, la duración va alineada
 * a la derecha del título desde sm y el tramo entre pasos se dibuja al desplazarse donde hay
 * animaciones ligadas al scroll (CSS, base.css); si no, queda fijo.
 */
export function ProcessTrack({
  steps,
  label,
  orientation = 'vertical',
  reveal = false,
  className,
}: ProcessTrackProps) {
  const horizontal = orientation === 'horizontal';
  return (
    <ol
      aria-label={label}
      data-reveal={reveal ? 'track' : undefined}
      className={cn(
        'hm-process-track relative space-y-0',
        horizontal && 'hm-process-track-h lg:grid lg:auto-cols-fr lg:grid-flow-col lg:gap-x-8',
        className,
      )}
    >
      {steps.map((step, index) => (
        <li
          key={step.id}
          className={cn(
            'relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 pb-5 last:pb-0',
            horizontal && 'lg:grid-cols-1 lg:content-start lg:gap-y-0 lg:pb-0',
          )}
        >
          {horizontal ? (
            <span
              aria-hidden
              className="hidden font-mono text-xs leading-4 tabular-nums text-text-3 lg:mb-3 lg:block"
            >
              {String(index + 1).padStart(2, '0')}
            </span>
          ) : null}
          <span
            aria-hidden
            data-node
            className={cn(
              'relative z-10 flex size-8 items-center justify-center border font-mono text-xs tabular-nums',
              index === 0
                ? 'border-amber bg-amber/12 text-amber-text'
                : 'border-control bg-background text-text-2',
            )}
          >
            {step.icon ?? String(index + 1).padStart(2, '0')}
          </span>
          <div
            className={cn(
              'min-w-0 max-w-[68ch] space-y-0.5 pt-1',
              horizontal && 'lg:max-w-none lg:space-y-1.5 lg:pt-4',
            )}
          >
            <p
              className={cn(
                'flex flex-wrap items-baseline gap-x-3 gap-y-0.5 sm:flex-nowrap sm:justify-between',
                horizontal && 'lg:flex-col lg:flex-wrap lg:items-start lg:gap-y-1',
              )}
            >
              <span className="sr-only">{index + 1}. </span>
              <span className="font-condensed text-lg font-medium leading-tight">{step.title}</span>
              <span className="shrink-0 font-mono text-xs text-text-3">{step.meta}</span>
            </p>
            <p className="text-pretty text-sm text-text-2">{step.detail}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
