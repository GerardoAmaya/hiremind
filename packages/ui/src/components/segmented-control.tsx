import { cn } from '../cn';

export interface SegmentedOption<V extends string> {
  readonly value: V;
  readonly label: string;
  /** Línea secundaria opcional (p. ej. qué permite el rol). */
  readonly detail?: string;
}

export interface SegmentedControlProps<V extends string> {
  readonly name: string;
  /** Texto del grupo (legend). Visible por defecto; `hideLegend` lo deja solo para lectores. */
  readonly legend: string;
  readonly hideLegend?: boolean;
  readonly options: readonly SegmentedOption<V>[];
  readonly value: V;
  readonly onChange: (value: V) => void;
  readonly disabled?: boolean;
  readonly size?: 'sm' | 'md';
  readonly className?: string;
}

/**
 * Selector de una opción con radios nativos: flechas, Tab y lectores de pantalla funcionan
 * sin JavaScript extra. La opción activa se marca con relleno ámbar y no solo con color.
 */
export function SegmentedControl<V extends string>({
  name,
  legend,
  hideLegend = false,
  options,
  value,
  onChange,
  disabled,
  size = 'md',
  className,
}: SegmentedControlProps<V>) {
  return (
    <fieldset className={cn('min-w-0 space-y-1.5', className)} disabled={disabled}>
      <legend className={cn('label-mono mb-1.5 text-text-2', hideLegend && 'sr-only')}>
        {legend}
      </legend>
      <div className="flex border border-border bg-code">
        {options.map((option) => {
          const id = `${name}-${option.value}`;
          const checked = option.value === value;
          return (
            <label
              key={option.value}
              htmlFor={id}
              className={cn(
                'relative flex flex-1 cursor-pointer flex-col justify-center border-r border-border last:border-r-0',
                'transition-colors duration-150 ease-hm-out',
                size === 'sm' ? 'min-h-8 px-2.5' : 'min-h-11 px-3',
                checked
                  ? 'bg-amber text-on-amber'
                  : 'text-code-foreground/80 hover:bg-amber/10 hover:text-code-foreground',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
              )}
            >
              <input
                id={id}
                type="radio"
                name={name}
                value={option.value}
                checked={checked}
                onChange={() => {
                  onChange(option.value);
                }}
                className="sr-only"
              />
              <span className="whitespace-nowrap font-mono text-xs uppercase tracking-[0.12em]">
                <span aria-hidden>{checked ? '■ ' : '□ '}</span>
                {option.label}
              </span>
              {option.detail ? (
                <span
                  className={cn(
                    'text-[0.6875rem] leading-tight',
                    checked ? 'text-on-amber/80' : 'text-code-foreground/60',
                  )}
                >
                  {option.detail}
                </span>
              ) : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
