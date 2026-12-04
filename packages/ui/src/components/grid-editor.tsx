import { useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';
import { Kbd } from './kbd';

export interface GridColumn {
  readonly key: string;
  readonly header: string;
  /** text (por defecto), number (alineado a la derecha, mono) o select nativo. */
  readonly kind?: 'text' | 'number' | 'select';
  /** Opciones del select (la primera vacía la agrega el editor). */
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly placeholder?: string;
  /** Sugerencias (datalist nativo), p. ej. el catálogo de cuentas. */
  readonly suggestions?: readonly string[];
  readonly maxLength?: number;
  /** Clase de ancho de la columna (p. ej. 'w-40'). */
  readonly width?: string;
  /**
   * Normaliza un valor pegado desde Excel. Devuelve '' si no se reconoce. En los select, si no hay
   * parser se acepta el valor o la etiqueta exactos (sin distinguir mayúsculas).
   */
  readonly parsePaste?: (raw: string) => string;
}

/** Fila del editor: todas las celdas son texto (los números se interpretan fuera). */
export type GridRow = { readonly id: string } & { readonly [key: string]: string };

export interface GridEditorLabels {
  readonly addRow: string;
  /** Encabezado (solo lector) de la columna de acciones. */
  readonly actions: string;
  /** Nombre accesible del botón de borrar fila n (1-based). */
  readonly deleteRow: (n: number) => string;
  /** Nombre accesible de una celda: "Monto, fila 3". */
  readonly cell: (column: string, n: number) => string;
  readonly empty: string;
  /** Anuncio tras pegar: "3 filas pegadas". */
  readonly pasted: (rows: number) => string;
  /** Anuncio cuando se llegó al máximo de filas al pegar. */
  readonly truncated: (max: number) => string;
  readonly rowAdded: (n: number) => string;
  readonly rowDeleted: (n: number) => string;
  /** Leyenda de atajos (texto corto para cada uno). */
  readonly shortcuts: { readonly next: string; readonly insert: string; readonly delete: string };
}

export interface GridEditorProps<R extends GridRow> {
  /** Prefijo de los ids de celda: `${id}-r${fila}-${columna}` (para enlazar errores). */
  readonly id: string;
  /** Nombre accesible de la tabla. */
  readonly label: string;
  readonly columns: readonly GridColumn[];
  readonly rows: readonly R[];
  readonly onChange: (rows: R[]) => void;
  readonly createRow: () => R;
  readonly maxRows: number;
  readonly disabled?: boolean;
  /** Errores ya traducidos por celda (`${fila}.${columna}`) o por fila (`${fila}`). */
  readonly errors?: Readonly<Record<string, string | undefined>>;
  /** Contenido de la columna izquierda (por defecto el número de fila). */
  readonly rowLabel?: (row: R, index: number) => ReactNode;
  /** Testigo a la derecha de cada fila (p. ej. el cuadre del asiento). */
  readonly rowAside?: (row: R, index: number) => ReactNode;
  /** Fila de totales: etiqueta y una celda por columna. */
  readonly footer?: {
    readonly label: ReactNode;
    readonly cells: Partial<Record<string, ReactNode>>;
  };
  readonly labels: GridEditorLabels;
  readonly className?: string | undefined;
}

// ---------------------------------------------------------------------------------------------
// Lógica pura (exportada para probarla sin DOM)
// ---------------------------------------------------------------------------------------------

/**
 * TSV como lo copia Excel o Google Sheets: filas por salto de línea, celdas por tabulador. Una celda
 * con tabuladores, saltos o comillas va entre comillas dobles y las comillas internas se duplican.
 * Se descarta la última línea vacía (Excel siempre termina en salto).
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let atCellStart = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && atCellStart) {
      quoted = true;
      atCellStart = false;
      continue;
    }
    if (ch === '\t') {
      row.push(cell);
      cell = '';
      atCellStart = true;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
      continue;
    }
    cell += ch;
    atCellStart = false;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** ¿El texto pegado trae más de una celda? Si no, se deja el pegado nativo del input. */
export function isMultiCellPaste(text: string): boolean {
  return /[\t\n\r]/.test(text.replace(/[\r\n]+$/, ''));
}

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

function pasteValue(column: GridColumn, raw: string): string {
  const value = raw.trim();
  if (column.parsePaste) return column.parsePaste(value);
  if (column.kind === 'select') {
    const wanted = fold(value);
    const match = column.options?.find((o) => fold(o.value) === wanted || fold(o.label) === wanted);
    return match?.value ?? '';
  }
  return column.maxLength ? value.slice(0, column.maxLength) : value;
}

/** ¿La primera fila pegada son los encabezados de las columnas? Entonces se salta. */
function isHeaderRow(cells: readonly string[], columns: readonly GridColumn[]): boolean {
  return (
    cells.length > 0 &&
    cells.every((cell, i) => {
      const column = columns[i];
      return column !== undefined && fold(cell) === fold(column.header);
    })
  );
}

/**
 * Vuelca una matriz pegada desde (fila, columna), agregando filas hasta `maxRows`. Lo que pasa de
 * la última columna se ignora.
 */
export function applyPaste<R extends GridRow>(
  rows: readonly R[],
  columns: readonly GridColumn[],
  at: { readonly row: number; readonly col: number },
  matrix: readonly (readonly string[])[],
  createRow: () => R,
  maxRows: number,
): { rows: R[]; written: number; truncated: boolean } {
  const data =
    matrix.length > 0 && at.col === 0 && isHeaderRow(matrix[0] ?? [], columns)
      ? matrix.slice(1)
      : matrix;
  const next = [...rows];
  let written = 0;
  let truncated = false;
  data.forEach((cells, offset) => {
    const target = at.row + offset;
    if (target >= maxRows) {
      truncated = true;
      return;
    }
    while (next.length <= target) next.push(createRow());
    const current = next[target] as R;
    const patch: Record<string, string> = {};
    cells.forEach((raw, i) => {
      const column = columns[at.col + i];
      if (column) patch[column.key] = pasteValue(column, raw);
    });
    next[target] = { ...current, ...patch };
    written += 1;
  });
  return { rows: next, written, truncated };
}

// ---------------------------------------------------------------------------------------------
// Componente
// ---------------------------------------------------------------------------------------------

const cellInput =
  'h-10 w-full min-w-0 bg-transparent px-2.5 font-mono text-sm text-code-foreground placeholder:text-code-foreground/35 focus:outline-none disabled:cursor-not-allowed';

/**
 * Tabla editable tipo hoja de cálculo, operable por completo con teclado: Tab recorre las celdas,
 * Enter baja a la fila siguiente (y crea una al final), ↑ ↓ cambian de fila, Ctrl/⌘+Enter inserta
 * una fila debajo y Ctrl/⌘+Shift+Retroceso borra la actual. Pegar varias filas copiadas de Excel
 * (TSV) llena la tabla desde la celda enfocada. Los cambios se anuncian en una región polite.
 */
export function GridEditor<R extends GridRow>({
  id,
  label,
  columns,
  rows,
  onChange,
  createRow,
  maxRows,
  disabled = false,
  errors = {},
  rowLabel,
  rowAside,
  footer,
  labels,
  className,
}: GridEditorProps<R>) {
  const [announcement, setAnnouncement] = useState('');
  const cellId = (row: number, key: string) => `${id}-r${row}-${key}`;
  const full = rows.length >= maxRows;

  const focusCell = (row: number, key: string) => {
    requestAnimationFrame(() => {
      const el = document.getElementById(cellId(row, key));
      if (el) el.focus();
      else document.getElementById(`${id}-add`)?.focus();
    });
  };

  const insertAfter = (index: number, key: string) => {
    if (full) return;
    const next = [...rows];
    next.splice(index + 1, 0, createRow());
    onChange(next);
    setAnnouncement(labels.rowAdded(index + 2));
    focusCell(index + 1, key);
  };

  const remove = (index: number, key: string) => {
    onChange(rows.filter((_, i) => i !== index));
    setAnnouncement(labels.rowDeleted(index + 1));
    const remaining = rows.length - 1;
    if (remaining === 0) {
      requestAnimationFrame(() => document.getElementById(`${id}-add`)?.focus());
    } else {
      focusCell(Math.min(index, remaining - 1), key);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number, column: GridColumn) => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.shiftKey && (event.key === 'Backspace' || event.key === 'Delete')) {
      event.preventDefault();
      remove(index, column.key);
      return;
    }
    if (mod && event.key === 'Enter') {
      event.preventDefault();
      insertAfter(index, column.key);
      return;
    }
    // En un select, Enter y las flechas son del control nativo.
    if (column.kind === 'select') return;
    if (event.key === 'Enter' && !event.altKey) {
      event.preventDefault();
      const target = event.shiftKey ? index - 1 : index + 1;
      if (target < 0) return;
      if (target >= rows.length) insertAfter(index, column.key);
      else focusCell(target, column.key);
      return;
    }
    if (event.key === 'ArrowDown' && index < rows.length - 1) {
      event.preventDefault();
      focusCell(index + 1, column.key);
    } else if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault();
      focusCell(index - 1, column.key);
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLElement>, index: number, colIndex: number) => {
    const text = event.clipboardData.getData('text/plain');
    if (!isMultiCellPaste(text)) return;
    event.preventDefault();
    const matrix = parseTsv(text);
    if (matrix.length === 0) return;
    const result = applyPaste(
      rows,
      columns,
      { row: index, col: colIndex },
      matrix,
      createRow,
      maxRows,
    );
    onChange(result.rows);
    setAnnouncement(
      [labels.pasted(result.written), result.truncated ? labels.truncated(maxRows) : '']
        .filter(Boolean)
        .join(' '),
    );
  };

  const update = (index: number, key: string, value: string) => {
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  };

  return (
    <div className={cn('min-w-0 space-y-2', className)}>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="overflow-x-auto border border-border bg-code">
        <table aria-label={label} className="w-full min-w-[36rem] border-collapse">
          <thead>
            <tr className="border-b border-border bg-panel">
              <th scope="col" className="w-12 px-2 py-2 text-left">
                <span className="sr-only">#</span>
              </th>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn(
                    'label-mono px-2.5 py-2 font-normal text-text-3',
                    column.kind === 'number' ? 'text-right' : 'text-left',
                    column.width,
                  )}
                >
                  {column.header}
                </th>
              ))}
              {rowAside ? <th scope="col" className="w-px" /> : null}
              <th scope="col" className="w-10">
                <span className="sr-only">{labels.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length + 2 + (rowAside ? 1 : 0)}
                  className="px-4 py-6 text-center text-sm text-code-foreground/60"
                >
                  {labels.empty}
                </td>
              </tr>
            ) : null}
            {rows.map((row, index) => {
              const rowError = errors[String(index)];
              return (
                <tr
                  key={row.id}
                  data-invalid={rowError ? '' : undefined}
                  className="group border-b border-border/70 last:border-b-0 data-[invalid]:shadow-[inset_2px_0_0_var(--hm-fail)]"
                >
                  <td className="px-2 align-middle font-mono text-[0.6875rem] tabular-nums text-code-foreground/50">
                    {rowLabel ? rowLabel(row, index) : String(index + 1).padStart(2, '0')}
                  </td>
                  {columns.map((column, colIndex) => {
                    const key = column.key;
                    const error = errors[`${index}.${key}`];
                    const inputId = cellId(index, key);
                    const common = {
                      id: inputId,
                      disabled,
                      'aria-label': labels.cell(column.header, index + 1),
                      'aria-invalid': error ? true : undefined,
                      'aria-describedby': error ? `${inputId}-error` : undefined,
                      title: error,
                      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
                        onKeyDown(event, index, column);
                      },
                      onPaste: (event: ClipboardEvent<HTMLElement>) => {
                        onPaste(event, index, colIndex);
                      },
                    };
                    return (
                      <td
                        key={key}
                        data-invalid={error ? '' : undefined}
                        className={cn(
                          'border-l border-border/70 p-0 align-middle',
                          'focus-within:shadow-[inset_0_0_0_1px_var(--hm-amber)]',
                          'data-[invalid]:bg-fail/10 data-[invalid]:shadow-[inset_0_-2px_0_var(--hm-fail)]',
                        )}
                      >
                        {column.kind === 'select' ? (
                          <select
                            {...common}
                            value={row[key] ?? ''}
                            onChange={(event) => {
                              update(index, key, event.target.value);
                            }}
                            className={cn(cellInput, 'appearance-none pr-6 [&>option]:bg-code')}
                          >
                            <option value="">—</option>
                            {column.options?.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            {...common}
                            type="text"
                            inputMode={column.kind === 'number' ? 'decimal' : undefined}
                            autoComplete="off"
                            spellCheck={column.kind === 'number' ? false : undefined}
                            maxLength={column.maxLength}
                            placeholder={column.placeholder}
                            list={column.suggestions ? `${id}-${key}-list` : undefined}
                            value={row[key] ?? ''}
                            onChange={(event) => {
                              update(index, key, event.target.value);
                            }}
                            className={cn(
                              cellInput,
                              column.kind === 'number' && 'text-right tabular-nums',
                            )}
                          />
                        )}
                        {error ? (
                          <span id={`${inputId}-error`} className="sr-only">
                            {error}
                          </span>
                        ) : null}
                      </td>
                    );
                  })}
                  {rowAside ? (
                    <td className="whitespace-nowrap border-l border-border/70 px-2 align-middle">
                      {rowAside(row, index)}
                    </td>
                  ) : null}
                  <td className="border-l border-border/70 p-0 text-center align-middle">
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={labels.deleteRow(index + 1)}
                      title={labels.deleteRow(index + 1)}
                      onClick={() => {
                        remove(index, columns[0]?.key ?? '');
                      }}
                      className="inline-flex size-10 items-center justify-center font-mono text-xs text-code-foreground/50 transition-colors duration-150 ease-hm-out hover:text-fail focus-visible:text-fail disabled:opacity-40"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {footer ? (
            <tfoot>
              <tr className="border-t border-border bg-panel">
                <th scope="row" className="label-mono px-2 py-2 text-left font-normal text-text-3">
                  {footer.label}
                </th>
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(
                      'px-2.5 py-2 font-mono text-sm tabular-nums',
                      column.kind === 'number' ? 'text-right' : 'text-left',
                    )}
                  >
                    {footer.cells[column.key] ?? null}
                  </td>
                ))}
                {rowAside ? <td /> : null}
                <td />
              </tr>
            </tfoot>
          ) : null}
        </table>
        {columns
          .filter((column) => column.suggestions)
          .map((column) => (
            <datalist key={column.key} id={`${id}-${column.key}-list`}>
              {column.suggestions?.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          id={`${id}-add`}
          disabled={disabled || full}
          onClick={() => {
            insertAfter(rows.length - 1, columns[0]?.key ?? '');
          }}
          className="inline-flex h-9 items-center gap-2 border border-dashed border-border px-3 font-mono text-xs text-text-2 transition-colors duration-150 ease-hm-out hover:border-amber hover:text-amber-text disabled:cursor-not-allowed disabled:opacity-50"
        >
          + {labels.addRow}
          <span className="tabular-nums text-text-3">
            {rows.length}/{maxRows}
          </span>
        </button>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-text-3">
          <span className="inline-flex items-center gap-1">
            <Kbd>↵</Kbd> {labels.shortcuts.next}
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>Ctrl</Kbd>
            <Kbd>↵</Kbd> {labels.shortcuts.insert}
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>Ctrl</Kbd>
            <Kbd>⇧</Kbd>
            <Kbd>⌫</Kbd> {labels.shortcuts.delete}
          </span>
        </p>
      </div>
    </div>
  );
}
