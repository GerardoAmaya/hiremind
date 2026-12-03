import type { ReactNode, Ref, TextareaHTMLAttributes } from 'react';
import { cn } from '../cn';

export interface TextAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> {
  readonly id: string;
  readonly label: string;
  readonly hint?: ReactNode;
  /** Mensaje ya traducido. Si existe, el campo queda aria-invalid. */
  readonly error?: string | undefined;
  /** Contador o acción a la derecha de la etiqueta. */
  readonly aside?: ReactNode;
  readonly ref?: Ref<HTMLTextAreaElement>;
}

/** Área de texto con el mismo lenguaje que TextField (consola, borde ámbar al enfocar, ERR). */
export function TextArea({
  id,
  label,
  hint,
  error,
  aside,
  className,
  disabled,
  ref,
  rows = 5,
  ...props
}: TextAreaProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="label-mono block text-text-2">
          {label}
        </label>
        {aside}
      </div>
      <textarea
        ref={ref}
        id={id}
        rows={rows}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(
          'block w-full resize-y border border-border bg-code px-3 py-2.5 font-mono text-sm leading-6 text-code-foreground',
          'placeholder:text-code-foreground/40 focus:outline-none',
          'transition-[border-color,box-shadow] duration-150 ease-hm-out',
          'focus:border-amber focus:shadow-[inset_2px_0_0_var(--hm-amber)]',
          'aria-[invalid=true]:border-fail/70',
          disabled && 'opacity-60',
        )}
        {...props}
      />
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
