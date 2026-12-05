import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';
import { Icon } from './icons';

export interface ListInputProps {
  readonly id: string;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  readonly values: readonly string[];
  readonly onChange: (values: string[]) => void;
  /** Valida un punto antes de agregarlo; devuelve el texto normalizado o null si no vale. */
  readonly normalize: (raw: string) => string | null;
  readonly max: number;
  readonly maxLength?: number;
  readonly disabled?: boolean;
  /** Textos ya traducidos. */
  readonly labels: {
    readonly placeholder: string;
    readonly add: string;
    readonly remove: (item: string) => string;
    readonly invalid: string;
    readonly full: string;
  };
  readonly className?: string | undefined;
}

/**
 * Lista editable de puntos cortos (responsabilidades, requisitos, beneficios): cada punto es una
 * fila con su botón de quitar; se agrega escribiendo y pulsando Enter o el botón. Lo inválido se
 * queda en el campo con un aviso, nunca se descarta en silencio.
 */
export function ListInput({
  id,
  label,
  hint,
  error,
  values,
  onChange,
  normalize,
  max,
  maxLength = 200,
  disabled = false,
  labels,
  className,
}: ListInputProps) {
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const full = values.length >= max;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error || invalid ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  const add = () => {
    if (draft.trim() === '' || full) return;
    const value = normalize(draft);
    if (value === null) {
      setInvalid(true);
      return;
    }
    if (!values.includes(value)) onChange([...values, value]);
    setDraft('');
    setInvalid(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      add();
    }
  };

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="label-mono block text-text-2">
          {label}
        </label>
        <span className="font-mono text-xs tabular-nums text-text-3">
          {values.length}/{max}
        </span>
      </div>
      {values.length > 0 ? (
        <ol aria-label={label} className="divide-y divide-border border border-border">
          {values.map((item, index) => (
            <li key={item} className="flex items-start gap-3 px-3 py-2">
              <span aria-hidden className="pt-0.5 font-mono text-xs tabular-nums text-text-3">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="min-w-0 flex-1 break-words text-sm text-foreground">{item}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={labels.remove(item)}
                title={labels.remove(item)}
                onClick={() => {
                  onChange(values.filter((v) => v !== item));
                }}
                className="inline-flex size-7 shrink-0 items-center justify-center text-text-3 transition-colors duration-150 hover:text-fail"
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      <div
        data-invalid={error || invalid ? '' : undefined}
        className={cn(
          'flex items-center border border-control bg-inset',
          'focus-within:border-ring focus-within:shadow-[inset_2px_0_0_var(--ring)]',
          'data-[invalid]:border-fail/70',
          (disabled || full) && 'opacity-60',
        )}
      >
        <input
          id={id}
          type="text"
          value={draft}
          maxLength={maxLength}
          disabled={disabled || full}
          placeholder={full ? labels.full : labels.placeholder}
          autoComplete="off"
          aria-invalid={error || invalid ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onKeyDown={onKeyDown}
          className="h-11 min-w-0 flex-1 bg-transparent px-3 text-sm text-inset-foreground placeholder:text-text-3 focus:outline-none"
        />
        <button
          type="button"
          disabled={disabled || full || draft.trim() === ''}
          onClick={add}
          className="label-mono inline-flex h-11 items-center gap-1.5 border-l border-border px-3 text-text-2 hover:text-foreground disabled:opacity-50"
        >
          <Icon name="plus" size={14} />
          {labels.add}
        </button>
      </div>
      {error || invalid ? (
        <p id={errorId} className="font-mono text-xs text-fail">
          <span className="mr-2 font-medium">ERR</span>
          {invalid ? labels.invalid : error}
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
