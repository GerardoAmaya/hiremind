import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

const corner = 'pointer-events-none absolute size-3 border-amber';

/** Panel con esquinas tipo visor (HUD). Úsalo para el avatar y el módulo de puntaje. */
export function HudFrame({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('relative border border-border bg-panel', className)} {...props}>
      <span aria-hidden className={cn(corner, '-left-px -top-px border-l-2 border-t-2')} />
      <span aria-hidden className={cn(corner, '-right-px -top-px border-r-2 border-t-2')} />
      <span aria-hidden className={cn(corner, '-bottom-px -left-px border-b-2 border-l-2')} />
      <span aria-hidden className={cn(corner, '-bottom-px -right-px border-b-2 border-r-2')} />
      {children}
    </div>
  );
}
