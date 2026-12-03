import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

/** Bloque de carga con barrido; decorativo (aria-hidden). Anuncia la carga con texto aparte. */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden
      className={cn('hm-skeleton relative overflow-hidden bg-panel-raised', className)}
      {...props}
    />
  );
}
