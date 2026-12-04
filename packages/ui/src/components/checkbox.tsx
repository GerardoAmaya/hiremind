import type { InputHTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> {
  readonly id: string;
  readonly label: ReactNode;
  readonly detail?: ReactNode;
  readonly error?: string | undefined;
}

/**
 * Casilla nativa (accesible sin JS) con marca cuadrada de consola: [■] marcada, [ ] vacía.
 * El estado se ve por forma y no solo por color.
 */
export function Checkbox({ id, label, detail, error, className, ...props }: CheckboxProps) {
  const detailId = detail ? `${id}-detail` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, detailId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label
        htmlFor={id}
        className={cn(
          'group flex cursor-pointer items-start gap-3',
          'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-ring',
        )}
      >
        <input
          id={id}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="peer sr-only"
          {...props}
        />
        <span
          aria-hidden
          className={cn(
            'mt-0.5 flex size-5 shrink-0 items-center justify-center border border-control bg-inset font-mono text-xs text-transparent',
            'peer-checked:border-ring peer-checked:text-amber-text',
            'peer-disabled:opacity-50',
          )}
        >
          ■
        </span>
        <span className="min-w-0 text-sm leading-6 text-foreground">{label}</span>
      </label>
      {detail ? (
        <p id={detailId} className="pl-8 text-xs text-text-3">
          {detail}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="pl-8 font-mono text-xs text-fail">
          <span className="mr-2 font-medium">ERR</span>
          {error}
        </p>
      ) : null}
    </div>
  );
}
