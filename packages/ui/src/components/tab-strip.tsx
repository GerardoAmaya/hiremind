import { useRef, type KeyboardEvent } from 'react';
import { cn } from '../cn';

export interface TabItem<V extends string> {
  readonly value: V;
  readonly label: string;
  /** Contador opcional a la derecha (comentarios, fallas...). */
  readonly count?: number | undefined;
}

export interface TabStripProps<V extends string> {
  /** Prefijo de ids: la pestaña es `${idPrefix}-tab-${value}` y su panel `${idPrefix}-panel-${value}`. */
  readonly idPrefix: string;
  /** Nombre accesible del grupo de pestañas. */
  readonly label: string;
  readonly items: readonly TabItem<V>[];
  readonly value: V;
  readonly onChange: (value: V) => void;
  readonly className?: string | undefined;
}

export const tabId = (prefix: string, value: string) => `${prefix}-tab-${value}`;
export const tabPanelId = (prefix: string, value: string) => `${prefix}-panel-${value}`;

/**
 * Pestañas WAI-ARIA con foco itinerante: flechas izquierda/derecha, Inicio y Fin mueven y
 * activan; solo la pestaña activa está en el orden de Tab. La activa lleva barra ámbar y
 * marca textual (no solo color). El panel lo pinta quien la usa con `tabPanelId`.
 */
export function TabStrip<V extends string>({
  idPrefix,
  label,
  items,
  value,
  onChange,
  className,
}: TabStripProps<V>) {
  const listRef = useRef<HTMLDivElement>(null);

  const focusTab = (next: V) => {
    onChange(next);
    listRef.current?.ownerDocument.getElementById(tabId(idPrefix, next))?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = items.findIndex((item) => item.value === value);
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % items.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    const item = items[next];
    if (item) focusTab(item.value);
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('flex overflow-x-auto border-b border-border', className)}
    >
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            id={tabId(idPrefix, item.value)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={tabPanelId(idPrefix, item.value)}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              onChange(item.value);
            }}
            className={cn(
              'relative flex h-11 shrink-0 items-center gap-2 px-4 font-mono text-xs uppercase tracking-[0.12em]',
              'transition-colors duration-150 ease-hm-out focus-visible:outline-offset-[-2px]',
              selected ? 'text-foreground' : 'text-text-3 hover:text-text-2',
            )}
          >
            <span aria-hidden className={selected ? 'text-amber-text' : 'text-text-3'}>
              {selected ? '▸' : '·'}
            </span>
            {item.label}
            {item.count !== undefined ? (
              <span
                className={cn(
                  'border px-1 tabular-nums',
                  selected ? 'border-amber/60 text-amber-text' : 'border-border text-text-3',
                )}
              >
                {item.count}
              </span>
            ) : null}
            <span
              aria-hidden
              className={cn(
                'absolute inset-x-0 bottom-[-1px] h-0.5 transition-colors duration-150',
                selected ? 'bg-amber' : 'bg-transparent',
              )}
            />
          </button>
        );
      })}
    </div>
  );
}
