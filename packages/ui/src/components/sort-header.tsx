import type { ReactNode } from 'react';
import { cn } from '../cn';

export type SortDirection = 'ascending' | 'descending';

export interface SortHeaderProps {
  readonly children: ReactNode;
  /** Dirección si esta columna es la del orden; null si no. */
  readonly direction: SortDirection | null;
  readonly onSort: () => void;
  /** Texto para lectores de pantalla que explica la acción ("Ordenar por puntaje"). */
  readonly actionLabel: string;
  readonly align?: 'left' | 'right';
  readonly className?: string | undefined;
}

/**
 * Cabecera de columna ordenable: th con aria-sort y un botón real dentro (Enter y Espacio
 * funcionan sin código extra). La flecha acompaña al texto; nunca comunica sola.
 */
export function SortHeader({
  children,
  direction,
  onSort,
  actionLabel,
  align = 'left',
  className,
}: SortHeaderProps) {
  return (
    <th
      scope="col"
      aria-sort={direction ?? 'none'}
      className={cn('px-2 py-1.5 font-normal', align === 'right' && 'text-right', className)}
    >
      <button
        type="button"
        onClick={onSort}
        className={cn(
          'label-mono inline-flex h-8 items-center gap-1.5 px-2 transition-colors duration-150',
          direction ? 'text-amber' : 'text-code-foreground/60 hover:text-code-foreground',
          align === 'right' && 'flex-row-reverse',
        )}
      >
        <span>{children}</span>
        <span aria-hidden className="w-2 font-mono">
          {direction === 'ascending' ? '▲' : direction === 'descending' ? '▼' : '·'}
        </span>
        <span className="sr-only">{actionLabel}</span>
      </button>
    </th>
  );
}
