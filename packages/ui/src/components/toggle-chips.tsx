import { cn } from '../cn';

export interface ToggleChipOption {
  readonly value: string;
  readonly label: string;
  /** Texto completo para el tooltip y el lector (p. ej. el ítem del backlog). */
  readonly description?: string;
}

export interface ToggleChipsProps {
  /** Nombre accesible del grupo. */
  readonly label: string;
  readonly options: readonly ToggleChipOption[];
  readonly values: readonly string[];
  readonly onChange: (values: string[]) => void;
  readonly disabled?: boolean;
  readonly className?: string | undefined;
}

/**
 * Selección múltiple con chips mono (botones aria-pressed). El orden del resultado sigue el de
 * `options`, no el de los clics, para que el valor sea estable.
 */
export function ToggleChips({
  label,
  options,
  values,
  onChange,
  disabled = false,
  className,
}: ToggleChipsProps) {
  const selected = new Set(values);
  const toggle = (value: string) => {
    const next = new Set(selected);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onChange(options.map((o) => o.value).filter((v) => next.has(v)));
  };
  return (
    <div role="group" aria-label={label} className={cn('flex flex-wrap gap-1.5', className)}>
      {options.map((option) => {
        const on = selected.has(option.value);
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            title={option.description}
            aria-label={option.description ? `${option.label}: ${option.description}` : undefined}
            onClick={() => {
              toggle(option.value);
            }}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 border px-2 font-mono text-xs tabular-nums',
              'transition-colors duration-150 ease-hm-out disabled:cursor-not-allowed disabled:opacity-60',
              on
                ? 'border-candidate bg-candidate/15 text-candidate'
                : 'border-border text-text-2 hover:border-candidate/60 hover:text-foreground',
            )}
          >
            <span aria-hidden>{on ? '■' : '□'}</span>
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
