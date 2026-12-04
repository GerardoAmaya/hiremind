import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface ChoiceTile<V extends string> {
  readonly value: V;
  readonly label: string;
  /** Una línea: qué implica elegirla. */
  readonly description: string;
  /** Ícono decorativo (SVG en línea, nunca emoji). */
  readonly icon?: ReactNode;
  /** Opción visible pero no elegible (p. ej. "próximamente"). */
  readonly disabled?: boolean;
  /** Marca corta a la derecha del título ("Próximamente"). */
  readonly badge?: string;
}

export interface ChoiceTilesProps<V extends string> {
  readonly name: string;
  readonly legend: string;
  readonly hint?: string;
  readonly options: readonly ChoiceTile<V>[];
  readonly value: V;
  readonly onChange: (value: V) => void;
  /** Mensaje ya traducido; marca el grupo como inválido. */
  readonly error?: string | undefined;
  /**
   * Familias opcionales: cada una con su rótulo y sus opciones lado a lado. Los radios comparten
   * `name`, así que las flechas recorren todas las familias como un solo grupo.
   */
  readonly groups?: readonly { readonly label: string; readonly values: readonly V[] }[];
  /** Columnas desde `sm` cuando no hay familias (por defecto 3). */
  readonly columns?: 2 | 3;
  readonly className?: string;
}

/**
 * Selector de una opción en forma de franja de consola: cada celda es un radio nativo con ícono,
 * nombre y una línea de detalle. Flechas y Tab funcionan sin JavaScript extra; las opciones
 * deshabilitadas se ven rayadas, siguen siendo legibles y el lector anuncia "no disponible".
 * La elegida se marca con riel ámbar, glifo ■ y borde, no solo con color.
 */
export function ChoiceTiles<V extends string>({
  name,
  legend,
  hint,
  options,
  value,
  onChange,
  error,
  groups,
  columns = 3,
  className,
}: ChoiceTilesProps<V>) {
  const hintId = hint ? `${name}-hint` : undefined;
  const errorId = error ? `${name}-error` : undefined;
  const tile = (option: ChoiceTile<V>) => {
    const id = `${name}-${option.value}`;
    const checked = option.value === value;
    return (
      <label
        key={option.value}
        htmlFor={id}
        data-state={option.disabled ? 'disabled' : checked ? 'checked' : 'idle'}
        className={cn(
          'group relative flex min-h-28 flex-col gap-3 p-4 transition-colors duration-150 ease-hm-out',
          'has-[:focus-visible]:z-10 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
          option.disabled
            ? 'cursor-not-allowed bg-panel bg-[repeating-linear-gradient(135deg,var(--hm-border)_0_1px,transparent_1px_10px)]'
            : checked
              ? 'cursor-pointer bg-panel-raised'
              : 'cursor-pointer bg-panel hover:bg-amber/5',
        )}
      >
        <input
          id={id}
          type="radio"
          name={name}
          value={option.value}
          checked={checked}
          disabled={option.disabled}
          onChange={() => {
            onChange(option.value);
          }}
          className="sr-only"
        />
        <span
          aria-hidden
          className={cn(
            'absolute inset-x-0 top-0 h-0.5 origin-left transition-transform duration-200 ease-hm-out',
            checked ? 'scale-x-100 bg-amber' : 'scale-x-0 bg-amber',
          )}
        />
        <span className="flex items-start justify-between gap-3">
          <span
            aria-hidden
            className={cn(
              'flex size-10 shrink-0 items-center justify-center border',
              option.disabled
                ? 'border-border text-text-3'
                : checked
                  ? 'border-amber text-amber-text'
                  : 'border-border text-text-2 group-hover:text-foreground',
            )}
          >
            {option.icon}
          </span>
          <span
            className={cn(
              'label-mono',
              option.disabled ? 'text-text-3' : checked ? 'text-amber-text' : 'text-text-3',
            )}
          >
            {option.badge ? option.badge : <span aria-hidden>{checked ? '■' : '□'}</span>}
          </span>
        </span>
        <span className="space-y-1">
          <span
            className={cn(
              'block font-condensed text-lg font-medium leading-tight',
              option.disabled && 'text-text-2',
            )}
          >
            {option.label}
          </span>
          <span
            className={cn(
              'block text-xs leading-5',
              option.disabled ? 'text-text-3' : 'text-text-2',
            )}
          >
            {option.description}
          </span>
        </span>
      </label>
    );
  };

  return (
    <fieldset
      className={cn('min-w-0 space-y-2', className)}
      aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="label-mono mb-2 text-text-2">{legend}</legend>
      {groups ? (
        <div className="grid gap-4 lg:grid-flow-col lg:auto-cols-fr">
          {groups.map((group) => {
            const items = group.values
              .map((v) => options.find((o) => o.value === v))
              .filter((o): o is ChoiceTile<V> => o !== undefined);
            return (
              <div
                key={group.label}
                role="group"
                aria-label={group.label}
                className={cn('min-w-0 space-y-2', items.length > 1 && 'lg:col-span-2')}
              >
                <p aria-hidden className="label-mono flex items-center gap-2 text-text-3">
                  <span className="h-px w-3 bg-amber" />
                  {group.label}
                </p>
                <div
                  className={cn(
                    'grid gap-px border bg-border',
                    items.length > 1 ? 'sm:grid-cols-2' : '',
                    error ? 'border-fail/70' : 'border-border',
                  )}
                >
                  {items.map(tile)}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          className={cn(
            'grid gap-px border bg-border',
            columns === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3',
            error ? 'border-fail/70' : 'border-border',
          )}
        >
          {options.map(tile)}
        </div>
      )}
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
    </fieldset>
  );
}
