import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';

export interface ComboboxOption<V extends string> {
  readonly value: V;
  /** Texto principal (también es lo que se busca). */
  readonly label: string;
  /** Línea secundaria corta (rama, visibilidad...). También entra en la búsqueda. */
  readonly detail?: string | undefined;
  /** Marca corta a la derecha ("Privado"). */
  readonly badge?: string | undefined;
}

export interface ComboboxProps<V extends string> {
  /** Obligatorio: une label, ayuda y lista con aria-*. */
  readonly id: string;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly placeholder: string;
  /** Texto cuando la búsqueda no encuentra nada (ya traducido). */
  readonly emptyText: string;
  readonly options: readonly ComboboxOption<V>[];
  /** Valor elegido actualmente (se marca en la lista con glifo y texto). */
  readonly value: V | null;
  /** Texto para lectores junto a la opción elegida ("actual"). */
  readonly currentLabel: string;
  readonly onSelect: (value: V) => void;
  readonly disabled?: boolean | undefined;
  /** Mientras se guarda la elección: deshabilita y marca aria-busy. */
  readonly busy?: boolean | undefined;
  /**
   * Muestra la opción elegida dentro del campo cuando no se está escribiendo (uso como selector
   * de formulario). Sin esto el campo solo muestra `placeholder`.
   */
  readonly showSelected?: boolean | undefined;
  /** Mensaje de error del campo (lo marca inválido y lo anuncia). */
  readonly error?: string | undefined;
  readonly className?: string | undefined;
}

// Sin acentos y en minúsculas, igual que la paleta de comandos.
function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** Filtra opciones: cada palabra debe aparecer en la etiqueta o el detalle. Conserva el orden. */
export function filterOptions<V extends string>(
  options: readonly ComboboxOption<V>[],
  query: string,
): ComboboxOption<V>[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...options];
  return options.filter((option) => {
    const haystack = normalize(`${option.label} ${option.detail ?? ''}`);
    return terms.every((term) => haystack.includes(term));
  });
}

/**
 * Combobox con lista filtrable (patrón combobox + listbox de WAI-ARIA, como la paleta de comandos):
 * el foco se queda en el campo y la opción activa se indica con aria-activedescendant.
 * Flecha abajo abre; flechas, Inicio/Fin recorren; Enter elige; Esc cierra y, si ya está cerrada,
 * borra la búsqueda. La opción elegida se marca con glifo ■ y texto, no solo con color.
 */
export function Combobox<V extends string>({
  id,
  label,
  hint,
  placeholder,
  emptyText,
  options,
  value,
  currentLabel,
  onSelect,
  disabled = false,
  busy = false,
  showSelected = false,
  error,
  className,
}: ComboboxProps<V>) {
  const baseId = useId();
  const listId = `${id}-list`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const selected = showSelected ? options.find((o) => o.value === value) : undefined;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const results = useMemo(() => filterOptions(options, query), [options, query]);
  const activeIndex = results.length === 0 ? -1 : Math.min(active, results.length - 1);
  const activeOption = open && activeIndex >= 0 ? results[activeIndex] : undefined;
  const optionId = (option: ComboboxOption<V>) => `${baseId}-opt-${option.value}`;
  const activeOptionId = activeOption ? optionId(activeOption) : undefined;
  const inactive = disabled || busy;

  // Mantener visible la opción activa al moverse con el teclado.
  useEffect(() => {
    if (!activeOptionId) return;
    const element = document.getElementById(activeOptionId);
    // jsdom no implementa scrollIntoView.
    if (element && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ block: 'nearest' });
    }
  }, [activeOptionId]);

  const choose = (option: ComboboxOption<V>) => {
    setOpen(false);
    setQuery('');
    onSelect(option.value);
  };

  const openAt = (index: number) => {
    setOpen(true);
    setActive(index);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const count = results.length;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open)
          openAt(
            Math.max(
              0,
              results.findIndex((o) => o.value === value),
            ),
          );
        else if (count) setActive((activeIndex + 1) % count);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) openAt(Math.max(0, count - 1));
        else if (count) setActive((activeIndex - 1 + count) % count);
        break;
      case 'Home':
        if (!open) return;
        event.preventDefault();
        setActive(0);
        break;
      case 'End':
        if (!open) return;
        event.preventDefault();
        setActive(Math.max(0, count - 1));
        break;
      case 'Enter':
        if (!open || !activeOption) return;
        event.preventDefault();
        choose(activeOption);
        break;
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        } else if (query) {
          event.preventDefault();
          setQuery('');
        }
        break;
      default:
        break;
    }
  };

  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="label-mono block text-text-2">
        {label}
      </label>
      <div className="relative">
        <div
          className={cn(
            'flex items-center border border-control bg-inset text-inset-foreground',
            'transition-[border-color,box-shadow] duration-150 ease-hm-out',
            'focus-within:border-ring focus-within:shadow-[inset_2px_0_0_var(--ring)]',
            inactive && 'opacity-60',
          )}
        >
          <span aria-hidden className="select-none pl-3 font-mono text-sm text-amber-text">
            /
          </span>
          <input
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeOptionId}
            aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
            aria-invalid={error ? true : undefined}
            aria-busy={busy || undefined}
            autoComplete="off"
            spellCheck={false}
            disabled={inactive}
            value={query}
            placeholder={selected ? selected.label : placeholder}
            onChange={(event) => {
              setQuery(event.target.value);
              openAt(0);
            }}
            onClick={() => {
              if (!open)
                openAt(
                  Math.max(
                    0,
                    results.findIndex((o) => o.value === value),
                  ),
                );
            }}
            onBlur={() => {
              setOpen(false);
            }}
            onKeyDown={onKeyDown}
            className={cn(
              'h-10 w-full min-w-0 bg-transparent px-3 font-mono text-sm text-inset-foreground focus:outline-none',
              // La opción elegida se lee como valor; al enfocar vuelve a verse como sugerencia.
              selected
                ? 'placeholder:text-inset-foreground focus:placeholder:text-text-3'
                : 'placeholder:text-text-3',
            )}
          />
          <span
            aria-hidden
            className={cn(
              'pr-3 font-mono text-xs text-text-3 transition-transform duration-150',
              open && 'rotate-180',
            )}
          >
            ▾
          </span>
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          hidden={!open}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto border border-border bg-panel-raised py-1 shadow-hm-pop"
        >
          {results.map((option, index) => {
            const isActive = index === activeIndex;
            const isCurrent = option.value === value;
            return (
              <li
                key={option.value}
                id={optionId(option)}
                role="option"
                aria-selected={isActive}
                onMouseMove={() => {
                  if (!isActive) setActive(index);
                }}
                // mousedown sin preventDefault quitaría el foco del campo (y cerraría la lista).
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  choose(option);
                }}
                className={cn(
                  'relative flex cursor-pointer items-center gap-3 px-3 py-2 text-sm',
                  isActive ? 'bg-amber/12 text-foreground' : 'text-text-2',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-y-1 left-0 w-0.5',
                    isActive ? 'bg-amber' : 'bg-transparent',
                  )}
                />
                <span
                  aria-hidden
                  className={cn('font-mono text-xs', isCurrent ? 'text-amber-text' : 'text-text-3')}
                >
                  {isCurrent ? '■' : '□'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[0.8125rem]">{option.label}</span>
                  {option.detail ? (
                    <span className="block truncate text-xs text-text-3">{option.detail}</span>
                  ) : null}
                </span>
                {isCurrent ? <span className="sr-only">({currentLabel})</span> : null}
                {option.badge ? (
                  <span className="label-mono shrink-0 border border-border px-1.5 py-0.5 text-text-3">
                    {option.badge}
                  </span>
                ) : null}
              </li>
            );
          })}
          {results.length === 0 ? (
            <li role="presentation" className="px-3 py-3 font-mono text-xs text-text-3">
              {emptyText}
            </li>
          ) : null}
        </ul>
      </div>
      {hint ? (
        <p id={hintId} className="text-xs text-text-3">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-fail">
          {error}
        </p>
      ) : null}
    </div>
  );
}
