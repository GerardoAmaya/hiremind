import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

const corner = 'pointer-events-none absolute size-3 border-amber';
const cross = 'hm-crosshair pointer-events-none absolute size-[11px] text-text-3';

export interface HudFrameProps extends HTMLAttributes<HTMLDivElement> {
  /** Las esquinas se cierran sobre el panel al montar, como una mira que fija el objetivo. */
  readonly lockOn?: boolean;
  /**
   * 'corners' (por defecto): panel con borde y esquinas ámbar de visor. 'crosshair': solo cuatro
   * cruces "+" finas en las esquinas, sin borde ni fondo, como las marcas de registro de una
   * plancha (enmarca un índice largo sin encerrarlo en una caja).
   */
  readonly variant?: 'corners' | 'crosshair' | undefined;
}

/** Panel con esquinas tipo visor (HUD). Úsalo para el avatar y el módulo de puntaje. */
export function HudFrame({
  className,
  children,
  lockOn = false,
  variant = 'corners',
  ...props
}: HudFrameProps) {
  if (variant === 'crosshair') {
    return (
      <div className={cn('relative', className)} {...props}>
        <span aria-hidden data-crosshair className={cn(cross, '-left-[6px] -top-[6px]')} />
        <span aria-hidden data-crosshair className={cn(cross, '-right-[6px] -top-[6px]')} />
        <span aria-hidden data-crosshair className={cn(cross, '-bottom-[6px] -left-[6px]')} />
        <span aria-hidden data-crosshair className={cn(cross, '-bottom-[6px] -right-[6px]')} />
        {children}
      </div>
    );
  }
  const lock = lockOn && 'hm-lock-on';
  return (
    <div className={cn('relative border border-border bg-panel', className)} {...props}>
      <span
        aria-hidden
        className={cn(
          corner,
          '-left-px -top-px border-l-2 border-t-2',
          lock,
          '[--hm-lock-x:-10px] [--hm-lock-y:-10px]',
        )}
      />
      <span
        aria-hidden
        className={cn(
          corner,
          '-right-px -top-px border-r-2 border-t-2',
          lock,
          '[--hm-lock-x:10px] [--hm-lock-y:-10px]',
        )}
      />
      <span
        aria-hidden
        className={cn(
          corner,
          '-bottom-px -left-px border-b-2 border-l-2',
          lock,
          '[--hm-lock-x:-10px] [--hm-lock-y:10px]',
        )}
      />
      <span
        aria-hidden
        className={cn(
          corner,
          '-bottom-px -right-px border-b-2 border-r-2',
          lock,
          '[--hm-lock-x:10px] [--hm-lock-y:10px]',
        )}
      />
      {children}
    </div>
  );
}
