import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '../cn';
import { Icon } from './icons';

export interface FilterMenuOption<T extends string = string> {
  readonly value: T;
  readonly label: string;
  /** Vacantes (o filas) que habría con esta opción marcada, según los demás filtros. */
  readonly count?: number | undefined;
}

export interface FilterMenuProps<T extends string = string> {
  /** Nombre de la faceta ("Área"): texto del botón y nombre accesible del grupo. */
  readonly label: string;
  readonly options: readonly FilterMenuOption<T>[];
  readonly selected: readonly T[];
  readonly onToggle: (value: T) => void;
  readonly onClear: () => void;
  readonly clearLabel: string;
  /** Texto accesible del número de opciones marcadas ("2 seleccionadas"). */
  readonly selectedLabel: (count: number) => string;
  readonly className?: string | undefined;
  /**
   * bar (por defecto): etiqueta mono de la barra de filtros. tab: mismo texto que las pestañas de
   * área de la página de empleos ("Más áreas"), para que el menú se lea como una pestaña más.
   */
  readonly variant?: 'bar' | 'tab';
}

/**
 * Faceta de filtro de selección múltiple: un botón de la barra (con el número de opciones
 * marcadas) que despliega casillas nativas. Patrón disclosure accesible: aria-expanded y
 * aria-controls; al abrir, el foco pasa a la primera casilla; flechas para moverse; Esc, clic
 * fuera o Tab fuera cierran (Esc devuelve el foco al botón). Sin estilos inline (CSP).
 */
export function FilterMenu<T extends string>({
  label,
  options,
  selected,
  onToggle,
  onClear,
  clearLabel,
  selectedLabel,
  className,
  variant = 'bar',
}: FilterMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const panelId = `${uid}-panel`;
  const count = selected.length;

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  const onPanelKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const inputs = Array.from(panelRef.current?.querySelectorAll<HTMLInputElement>('input') ?? []);
    const index = inputs.indexOf(document.activeElement as HTMLInputElement);
    const next =
      inputs[(index + (event.key === 'ArrowDown' ? 1 : -1) + inputs.length) % inputs.length];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  };

  return (
    <div
      ref={rootRef}
      className={cn('relative', className)}
      onBlur={(event) => {
        // Tab fuera del menú lo cierra (sin robar el foco). Sin relatedTarget (clic en una
        // etiqueta, que no recibe foco) no se cierra: el clic fuera ya lo cubre pointerdown.
        const next = event.relatedTarget;
        if (open && next !== null && !event.currentTarget.contains(next)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((value) => !value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            close(true);
          }
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={cn(
          'group inline-flex h-full min-h-11 w-full items-center justify-between gap-2 text-sm transition-colors duration-150',
          variant === 'tab' ? 'px-3' : 'px-3.5',
          count > 0 ? 'text-foreground' : 'text-text-2 hover:text-foreground',
          open && 'bg-inset text-foreground',
        )}
      >
        <span className={cn('whitespace-nowrap', variant === 'bar' && 'label-mono')}>{label}</span>
        {count > 0 ? (
          // El dígito visible no entra al nombre accesible (se leería dos veces): una sola frase
          // para lectores de pantalla, separada de la etiqueta ("Modalidad (1 seleccionada)").
          <>
            <span
              aria-hidden
              className="inline-flex h-5 min-w-5 items-center justify-center bg-amber px-1 font-mono text-[0.6875rem] font-medium tabular-nums text-on-amber"
            >
              {count}
            </span>
            <span className="sr-only"> ({selectedLabel(count)})</span>
          </>
        ) : null}
        <Icon
          name="chevronDown"
          size={14}
          className={cn(
            'text-text-3 transition-transform duration-150 group-hover:text-foreground',
            open && 'rotate-180',
          )}
        />
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          role="group"
          aria-label={label}
          onKeyDown={onPanelKey}
          // Un clic en una etiqueta movería el foco al contenedor enfocable más cercano (p. ej.
          // <main tabIndex=-1>) y el blur cerraría el menú antes del clic: el foco se queda aquí.
          onMouseDown={(event) => {
            if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
          }}
          className="hm-pop-in absolute right-0 top-[calc(100%+6px)] z-30 w-64 border border-control bg-panel p-1.5 shadow-hm-pop"
        >
          <ul className="max-h-72 overflow-y-auto">
            {options.map((option) => {
              const id = `${uid}-${option.value}`;
              const checked = selected.includes(option.value);
              const empty = option.count === 0 && !checked;
              return (
                <li key={option.value}>
                  <label
                    htmlFor={id}
                    className={cn(
                      'flex min-h-10 cursor-pointer items-center gap-3 px-2.5 text-sm',
                      'has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring',
                      'hover:bg-inset',
                      empty ? 'text-text-3' : 'text-foreground',
                    )}
                  >
                    <input
                      id={id}
                      type="checkbox"
                      className="peer sr-only"
                      checked={checked}
                      onChange={(event) => {
                        // El foco sigue a la opción elegida (también con el ratón).
                        event.currentTarget.focus();
                        onToggle(option.value);
                      }}
                    />
                    <span
                      aria-hidden
                      className="flex size-4 shrink-0 items-center justify-center border border-control bg-inset text-transparent peer-checked:border-amber peer-checked:bg-amber peer-checked:text-on-amber"
                    >
                      <Icon name="check" size={12} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {option.count !== undefined ? (
                      <span className="font-mono text-xs tabular-nums text-text-3">
                        {option.count}
                      </span>
                    ) : null}
                  </label>
                </li>
              );
            })}
          </ul>
          {count > 0 ? (
            <div className="mt-1 border-t border-border pt-1">
              <button
                type="button"
                onClick={() => {
                  onClear();
                  close(true);
                }}
                className="flex min-h-9 w-full items-center px-2.5 text-left text-sm text-text-2 hover:bg-inset hover:text-foreground"
              >
                {clearLabel}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface FilterTokenProps {
  /** Texto visible del filtro activo ("Remoto"). */
  readonly label: string;
  /** Nombre de la faceta para el lector de pantalla ("Modalidad"). */
  readonly facet: string;
  /** Plantilla accesible del botón ("Quitar filtro"). */
  readonly removeLabel: string;
  readonly onRemove: () => void;
}

/** Filtro activo que se quita con un clic (o Enter/Espacio): el estado se ve por texto y forma. */
export function FilterToken({ label, facet, removeLabel, onRemove }: FilterTokenProps) {
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`${removeLabel}: ${facet}, ${label}`}
      className="hm-pop-in group inline-flex h-7 items-center gap-1.5 border border-amber/50 bg-amber/10 pl-2 pr-1 text-xs text-foreground transition-colors duration-150 hover:border-amber hover:bg-amber/20"
    >
      <span aria-hidden>{label}</span>
      <Icon name="close" size={13} className="text-text-3 group-hover:text-foreground" />
    </button>
  );
}
