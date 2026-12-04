import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

const corner = 'pointer-events-none absolute size-3 border-amber';

export interface HudFrameProps extends HTMLAttributes<HTMLDivElement> {
  /** Las esquinas se cierran sobre el panel al montar, como una mira que fija el objetivo. */
  readonly lockOn?: boolean;
}

/** Panel con esquinas tipo visor (HUD). Úsalo para el avatar y el módulo de puntaje. */
export function HudFrame({ className, children, lockOn = false, ...props }: HudFrameProps) {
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
