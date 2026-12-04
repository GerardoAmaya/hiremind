import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

/** Tecla de atajo (⌘K, G J...). */
export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center border border-border bg-inset px-1 font-mono text-[0.625rem] uppercase leading-none text-text-2',
        className,
      )}
      {...props}
    />
  );
}
