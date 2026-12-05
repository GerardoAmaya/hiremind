import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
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
    /** El punto ya está en la lista (se queda en el campo, no se descarta en silencio). */
    readonly duplicate: string;
    readonly full: string;
  };
  readonly className?: string | undefined;
}

/**
 * Lista editable de puntos cortos (responsabilidades, requisitos, beneficios): cada punto es una
 * fila con su botón de quitar; se agrega escribiendo y pulsando Enter o el botón. Lo inválido se
 * queda en el campo con un aviso, nunca se descarta en silencio (tampoco un punto repetido).
 *
 * Foco (WCAG 2.4.3): al quitar un punto, el foco pasa al botón de quitar del siguiente (o del
 * anterior, o al campo si la lista queda vacía); nunca cae al <body>. Al llegar al tope, el campo
 * no se deshabilita (perdería el foco): queda de solo lectura con aria-disabled y el aviso.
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
  const [problem, setProblem] = useState<'invalid' | 'duplicate' | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const removeRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // Índice del botón de quitar que recibe el foco cuando llegue la lista nueva (-1: el campo).
  const pendingFocus = useRef<number | null>(null);
  const full = values.length >= max;
  const locked = disabled || full;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error || problem ? `${id}-error` : undefined;
  const fullId = full && !disabled ? `${id}-full` : undefined;
  const describedBy = [errorId, fullId, hintId].filter(Boolean).join(' ') || undefined;

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const button = target >= 0 ? removeRefs.current[target] : null;
    (button ?? inputRef.current)?.focus();
  }, [values]);

  const add = () => {
    if (draft.trim() === '' || locked) return;
    const value = normalize(draft);
    if (value === null) {
      setProblem('invalid');
      return;
    }
    if (values.includes(value)) {
      setProblem('duplicate');
      return;
    }
    onChange([...values, value]);
    setDraft('');
    setProblem(null);
    // Si se agregó con el botón (que se deshabilita al quedar vacío el campo), el foco vuelve al
    // campo para seguir escribiendo.
    inputRef.current?.focus();
  };

  const remove = (index: number) => {
    const next = values.filter((_, i) => i !== index);
    pendingFocus.current = next.length === 0 ? -1 : Math.min(index, next.length - 1);
    onChange(next);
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
                ref={(node) => {
                  removeRefs.current[index] = node;
                }}
                type="button"
                disabled={disabled}
                aria-label={labels.remove(item)}
                title={labels.remove(item)}
                onClick={() => {
                  remove(index);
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
        data-invalid={error || problem ? '' : undefined}
        className={cn(
          'flex items-center border border-control bg-inset',
          'focus-within:border-ring focus-within:shadow-[inset_2px_0_0_var(--ring)]',
          'data-[invalid]:border-fail/70',
          locked && 'opacity-60',
        )}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          value={draft}
          maxLength={maxLength}
          disabled={disabled}
          readOnly={full}
          aria-disabled={full ? true : undefined}
          placeholder={full ? labels.full : labels.placeholder}
          autoComplete="off"
          aria-invalid={error || problem ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => {
            setDraft(event.target.value);
            setProblem(null);
          }}
          onKeyDown={onKeyDown}
          className="h-11 min-w-0 flex-1 bg-transparent px-3 text-sm text-inset-foreground placeholder:text-text-3 focus:outline-none"
        />
        <button
          type="button"
          disabled={locked || draft.trim() === ''}
          onClick={add}
          className="label-mono inline-flex h-11 items-center gap-1.5 border-l border-border px-3 text-text-2 hover:text-foreground disabled:opacity-50"
        >
          <Icon name="plus" size={14} />
          {labels.add}
        </button>
      </div>
      {error || problem ? (
        <p id={errorId} className="font-mono text-xs text-fail">
          <span className="mr-2 font-medium">ERR</span>
          {problem === 'invalid'
            ? labels.invalid
            : problem === 'duplicate'
              ? labels.duplicate
              : error}
        </p>
      ) : null}
      {fullId ? (
        <p id={fullId} className="text-xs text-text-2">
          {labels.full}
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
