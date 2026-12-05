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
  /** id de un texto de ayuda del grupo (aria-describedby del fieldset). */
  readonly describedBy?: string;
  readonly size?: 'sm' | 'md';
  /**
   * `vertical` apila las opciones: para columnas angostas donde las etiquetas no caben en fila.
   * `grid` las reparte en dos columnas en móvil y vuelve a la fila desde `sm`: para filtros
   * que en 320–375 px no caben en una sola línea. `responsive` las apila en móvil y las pone en
   * fila desde `sm`: para etiquetas largas que en 390 px no caben ni en dos columnas (y que
   * envuelven si aun así no caben).
   */
  readonly orientation?: 'horizontal' | 'vertical' | 'grid' | 'responsive';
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
  describedBy,
  size = 'md',
  orientation = 'horizontal',
  className,
}: SegmentedControlProps<V>) {
  const vertical = orientation === 'vertical';
  const grid = orientation === 'grid';
  const responsive = orientation === 'responsive';
  // En la rejilla de dos columnas la última fila no lleva borde inferior; si el número de
  // opciones es impar, la última ocupa la fila completa.
  const lastRowStart = options.length - (options.length % 2 === 0 ? 2 : 1);
  return (
    <fieldset
      className={cn('group/segmented min-w-0 space-y-1.5', className)}
      disabled={disabled}
      aria-describedby={describedBy}
    >
      <legend className={cn('label-mono mb-1.5 text-text-2', hideLegend && 'sr-only')}>
        {legend}
      </legend>
      <div
        className={cn(
          'flex border border-control bg-inset',
          vertical && 'flex-col',
          responsive && 'flex-col sm:flex-row',
          grid && 'grid grid-cols-2 sm:flex',
        )}
      >
        {options.map((option, index) => {
          const id = `${name}-${option.value}`;
          const checked = option.value === value;
          return (
            <label
              key={option.value}
              htmlFor={id}
              className={cn(
                'relative flex min-w-0 flex-1 cursor-pointer flex-col justify-center border-border',
                grid
                  ? cn(
                      index % 2 === 0 && index !== options.length - 1 && 'border-r',
                      index < lastRowStart && 'border-b',
                      index === options.length - 1 && options.length % 2 === 1 && 'col-span-2',
                      'sm:flex-auto sm:border-b-0 sm:border-r sm:last:border-r-0',
                    )
                  : vertical
                    ? 'border-b last:border-b-0'
                    : responsive
                      ? // Base según el contenido en fila: con un contenedor `w-fit`, el ancho suma
                        // las etiquetas completas y solo envuelven si no caben en la columna.
                        'border-b last:border-b-0 sm:flex-auto sm:border-b-0 sm:border-r sm:last:border-r-0'
                      : 'border-r last:border-r-0',
                'transition-colors duration-150 ease-hm-out',
                // Deshabilitado: se ve inactivo y sin hover (antes parecía un control roto).
                'group-disabled/segmented:cursor-not-allowed group-disabled/segmented:opacity-60',
                size === 'sm' ? 'min-h-8 px-2.5' : 'min-h-11 px-3',
                checked
                  ? 'bg-amber text-on-amber'
                  : 'text-text-2 group-enabled/segmented:hover:bg-amber/10 group-enabled/segmented:hover:text-inset-foreground',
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
              {/* En `responsive` la etiqueta puede envolver: un idioma largo o un conteo de dos
                  cifras nunca se sale del borde. */}
              <span
                className={cn(
                  'font-mono text-xs uppercase tracking-[0.12em]',
                  responsive ? 'whitespace-normal text-balance py-2' : 'whitespace-nowrap',
                )}
              >
                <span aria-hidden>{checked ? '■ ' : '□ '}</span>
                {option.label}
              </span>
              {option.detail ? (
                <span
                  className={cn(
                    'text-[0.6875rem] leading-tight',
                    checked ? 'text-on-amber/80' : 'text-text-3',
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
