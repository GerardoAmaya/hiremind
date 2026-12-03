import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '../cn';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  /** Obligatorio: une label, ayuda y error con aria-describedby. */
  readonly id: string;
  readonly label: string;
  readonly hint?: ReactNode;
  /** Mensaje ya traducido. Si existe, el campo queda aria-invalid. */
  readonly error?: string;
  /** Acción al final del campo (p. ej. mostrar contraseña). */
  readonly trailing?: ReactNode;
  readonly ref?: Ref<HTMLInputElement>;
}

/**
 * Campo de texto estilo consola: prompt ámbar, borde que se enciende al enfocar
 * y error con prefijo ERR (el rojo nunca va solo).
 */
export function TextField({
  id,
  label,
  hint,
  error,
  trailing,
  className,
  disabled,
  ref,
  ...props
}: TextFieldProps) {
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
          'flex items-center border border-border bg-code text-code-foreground',
          'transition-[border-color,box-shadow] duration-150 ease-hm-out',
          'focus-within:border-amber focus-within:shadow-[inset_2px_0_0_var(--hm-amber)]',
          'data-[invalid]:border-fail/70 data-[invalid]:focus-within:shadow-[inset_2px_0_0_var(--hm-fail)]',
          disabled && 'opacity-60',
        )}
      >
        <span aria-hidden className="select-none pl-3 font-mono text-sm text-amber">
          &gt;
        </span>
        <input
          ref={ref}
          id={id}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            'h-11 w-full min-w-0 bg-transparent px-2.5 font-mono text-sm text-code-foreground',
            'placeholder:text-code-foreground/40 focus:outline-none',
          )}
          {...props}
        />
        {trailing}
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
