import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export function MonoLabel({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn('label-mono text-text-3', className)} {...props} />;
}
