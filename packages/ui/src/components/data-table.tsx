import type { ReactNode } from 'react';
import { cn } from '../cn';
import { Skeleton } from './skeleton';

export interface DataColumn<Row> {
  readonly id: string;
  readonly header: string;
  readonly cell: (row: Row) => ReactNode;
  /** Clases de la celda (ancho, alineación, ocultar en móvil...). */
  readonly className?: string | undefined;
  /** La primera columna con `rowHeader` se marca como th scope=row. */
  readonly rowHeader?: boolean | undefined;
}

export interface DataTableProps<Row> {
  readonly columns: readonly DataColumn<Row>[];
  readonly rows: readonly Row[];
  readonly rowKey: (row: Row) => string;
  /** Título accesible de la tabla (caption) y de la región desplazable. */
  readonly caption: string;
  readonly empty?: ReactNode;
  readonly className?: string | undefined;
  /** Filas de carga al final (p. ej. mientras llega la página siguiente). */
  readonly loadingRows?: number | undefined;
}

/**
 * Tabla densa de Mission Control: cabeceras mono en mayúsculas, filas con línea ámbar al pasar o
 * enfocar dentro, números tabulares. Tabla real (th/scope) para lectores de pantalla.
 * En pantallas estrechas la región se desplaza en horizontal y es enfocable con teclado.
 * Cada fila lleva `data-row-key` y tabIndex -1: una lista paginada puede mover el foco a la
 * primera fila nueva tras "Cargar más" sin sumar paradas de tabulación.
 */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  caption,
  empty,
  className,
  loadingRows = 0,
}: DataTableProps<Row>) {
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className={cn('overflow-x-auto border border-border bg-panel', className)}
    >
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border bg-inset">
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                className={cn(
                  'label-mono whitespace-nowrap px-4 py-2.5 font-normal text-text-3',
                  column.className,
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && loadingRows === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-10 text-center text-text-3">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={rowKey(row)}
                data-row-key={rowKey(row)}
                tabIndex={-1}
                className={cn(
                  'group relative border-b border-border last:border-b-0',
                  'transition-colors duration-150 hover:bg-panel-raised focus-within:bg-panel-raised',
                  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                )}
              >
                {columns.map((column, index) => {
                  const Cell = column.rowHeader ? 'th' : 'td';
                  return (
                    <Cell
                      key={column.id}
                      scope={column.rowHeader ? 'row' : undefined}
                      className={cn(
                        'px-4 py-3 align-middle font-normal tabular-nums',
                        index === 0 &&
                          'shadow-[inset_2px_0_0_transparent] group-hover:shadow-[inset_2px_0_0_var(--ring)] group-focus-within:shadow-[inset_2px_0_0_var(--ring)]',
                        column.className,
                      )}
                    >
                      {column.cell(row)}
                    </Cell>
                  );
                })}
              </tr>
            ))
          )}
          {Array.from({ length: loadingRows }, (_, i) => (
            <tr
              key={`loading-${String(i)}`}
              aria-hidden
              className="border-b border-border last:border-b-0"
            >
              {columns.map((column) => (
                <td key={column.id} className={cn('px-4 py-3', column.className)}>
                  <Skeleton className="h-4 w-full max-w-[12rem]" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
