import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

const tones = {
  neutral: 'border-border text-text-2',
  amber: 'border-amber/60 text-amber-text',
  candidate: 'border-candidate/60 text-candidate',
  pass: 'border-pass/60 text-pass',
  fail: 'border-fail/60 text-fail',
} as const;

export interface TagProps extends HTMLAttributes<HTMLSpanElement> {
  readonly tone?: keyof typeof tones;
}

/** Etiqueta compacta monoespaciada (rol, estado). Siempre con texto, nunca solo color. */
export function Tag({ tone = 'neutral', className, ...props }: TagProps) {
  return (
    <span
      className={cn(
        'label-mono inline-flex h-6 items-center gap-1.5 border px-2 leading-none',
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
