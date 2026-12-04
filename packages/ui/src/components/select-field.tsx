import type { ReactNode, Ref, SelectHTMLAttributes } from 'react';
import { cn } from '../cn';

export interface SelectFieldProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> {
  readonly id: string;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  readonly ref?: Ref<HTMLSelectElement>;
}

/** Select nativo (teclado y lectores gratis) con la piel de consola de TextField. */
export function SelectField({
  id,
  label,
  hint,
  error,
  className,
  disabled,
  children,
  ref,
  ...props
}: SelectFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="label-mono block text-text-2">
        {label}
      </label>
      <div
        data-invalid={error ? '' : undefined}
        className={cn(
          'relative flex items-center border border-control bg-inset text-inset-foreground',
          'focus-within:border-ring focus-within:shadow-[inset_2px_0_0_var(--ring)]',
          'data-[invalid]:border-fail/70',
          disabled && 'opacity-60',
        )}
      >
        <select
          ref={ref}
          id={id}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="h-11 w-full min-w-0 appearance-none bg-transparent pl-3 pr-9 font-mono text-sm text-inset-foreground focus:outline-none [&>option]:bg-inset"
          {...props}
        >
          {children}
        </select>
        <span
          aria-hidden
          className="pointer-events-none absolute right-3 font-mono text-xs text-amber-text"
        >
          ▾
        </span>
      </div>
      {error ? (
        <p id={errorId} className="font-mono text-xs text-fail">
          <span className="mr-2 font-medium">ERR</span>
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-xs text-text-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
