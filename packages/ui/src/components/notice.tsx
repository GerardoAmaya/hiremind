import type { HTMLAttributes, Ref } from 'react';
import { cn } from '../cn';

const tones = {
  fail: { bar: 'bg-fail', tag: 'text-fail', label: 'ERR' },
  pass: { bar: 'bg-pass', tag: 'text-pass', label: 'OK' },
  info: { bar: 'bg-candidate', tag: 'text-candidate', label: 'INFO' },
  warn: { bar: 'bg-amber', tag: 'text-amber-text', label: 'WARN' },
} as const;

export interface NoticeProps extends HTMLAttributes<HTMLDivElement> {
  readonly tone?: keyof typeof tones;
  /** Prefijo textual: el color nunca comunica solo. Por defecto ERR / OK / INFO / WARN. */
  readonly label?: string;
  readonly ref?: Ref<HTMLDivElement>;
}

/**
 * Aviso en línea con barra lateral de color y prefijo monoespaciado.
 * `fail` usa role=alert (se anuncia al instante); el resto role=status.
 * Lleva tabIndex=-1 para poder moverle el foco tras un error de envío.
 */
export function Notice({ tone = 'info', label, className, children, ref, ...props }: NoticeProps) {
  const style = tones[tone];
  return (
    <div
      ref={ref}
      role={tone === 'fail' ? 'alert' : 'status'}
      tabIndex={-1}
      className={cn(
        'relative flex gap-3 border border-border bg-panel-raised py-3 pl-4 pr-3 text-sm text-foreground',
        'focus-visible:outline-offset-0',
        className,
      )}
      {...props}
    >
      <span aria-hidden className={cn('absolute inset-y-0 left-0 w-[3px]', style.bar)} />
      <span className={cn('label-mono shrink-0 pt-px font-medium', style.tag)}>
        {label ?? style.label}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
