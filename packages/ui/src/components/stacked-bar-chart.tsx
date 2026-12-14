import { useId, useState } from 'react';
import { cn } from '../cn';
import { Pager, pageCount } from './pager';

/** Tonos de serie: solo tokens del sistema (relleno SVG y testigo de la leyenda). */
const tones = {
  amber: { fill: 'fill-amber-mark', swatch: 'bg-amber-mark' },
  candidate: { fill: 'fill-candidate', swatch: 'bg-candidate' },
  pass: { fill: 'fill-pass', swatch: 'bg-pass' },
  fail: { fill: 'fill-fail', swatch: 'bg-fail' },
  text2: { fill: 'fill-text-2', swatch: 'bg-text-2' },
  muted: { fill: 'fill-text-3', swatch: 'bg-text-3' },
} as const;

export type ChartTone = keyof typeof tones;
/** Orden fijo para asignar tonos a series sin depender de los datos. */
export const CHART_TONE_ORDER: readonly ChartTone[] = [
  'amber',
  'candidate',
  'pass',
  'text2',
  'muted',
  'fail',
];

export interface ChartSeries {
  readonly id: string;
  readonly label: string;
  readonly tone: ChartTone;
}

export interface ChartCategory {
  readonly id: string;
  /** Etiqueta corta del eje (p. ej. "03 dic"). */
  readonly label: string;
}

/** Textos del paginador de la tabla (los pasa quien llama, como el resto de etiquetas). */
export interface StackedBarChartPagerLabels {
  /** Nombre accesible del nav del paginador. */
  readonly label: string;
  readonly prev: string;
  readonly next: string;
  /** Estado anunciado ("Página 2 de 3"). */
  readonly status: (page: number, pages: number) => string;
}

export interface StackedBarChartProps {
  readonly categories: readonly ChartCategory[];
  readonly series: readonly ChartSeries[];
  /** values[categoryId][seriesId]; lo que falte cuenta como 0. */
  readonly values: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly formatValue: (value: number) => string;
  /** Resumen accesible de la figura (role=img). */
  readonly summary: string;
  readonly tableCaption: string;
  readonly categoryHeader: string;
  readonly totalHeader: string;
  readonly showTableLabel: string;
  readonly hideTableLabel: string;
  readonly emptyText: string;
  /**
   * Si se indica, la tabla muestra los días más recientes primero y de a `tablePageSize` filas,
   * con paginador (requiere `tablePager`). Sin él, la tabla lista todo en orden cronológico.
   */
  readonly tablePageSize?: number | undefined;
  readonly tablePager?: StackedBarChartPagerLabels | undefined;
  readonly className?: string | undefined;
}

const WIDTH = 640;
const HEIGHT = 200;
const PLOT_TOP = 12;
const PLOT_BOTTOM = 170;
const PLOT_LEFT = 4;
const PLOT_RIGHT = WIDTH - 4;

/**
 * Barras apiladas en SVG puro (atributos, sin estilos inline: CSP estricta). Una figura con
 * resumen para lectores de pantalla, leyenda con texto y una tabla con los mismos datos: oculta
 * a la vista pero presente para lectores, y visible con el botón.
 */
export function StackedBarChart({
  categories,
  series,
  values,
  formatValue,
  summary,
  tableCaption,
  categoryHeader,
  totalHeader,
  showTableLabel,
  hideTableLabel,
  emptyText,
  tablePageSize,
  tablePager,
  className,
}: StackedBarChartProps) {
  const [showTable, setShowTable] = useState(false);
  const [tablePage, setTablePage] = useState(1);
  const tableId = useId();
  const valueOf = (category: string, s: string) => {
    const v = values[category]?.[s] ?? 0;
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  const totals = categories.map((c) => series.reduce((sum, s) => sum + valueOf(c.id, s.id), 0));
  const max = Math.max(0, ...totals);

  if (categories.length === 0 || max === 0) {
    return (
      <p
        className={cn(
          'border border-dashed border-border px-4 py-8 text-sm text-text-3',
          className,
        )}
      >
        {emptyText}
      </p>
    );
  }

  // Tabla paginada: más recientes primero. Las categorías llegan en orden cronológico.
  const paged = tablePageSize !== undefined && tablePageSize > 0 && tablePager !== undefined;
  const pages = paged ? pageCount(categories.length, tablePageSize) : 1;
  const currentPage = Math.min(tablePage, pages);
  const tableRows = categories.map((category, index) => ({ category, total: totals[index] ?? 0 }));
  const visibleRows = paged
    ? tableRows
        .slice()
        .reverse()
        .slice((currentPage - 1) * tablePageSize, currentPage * tablePageSize)
    : tableRows;

  const slot = (PLOT_RIGHT - PLOT_LEFT) / categories.length;
  const barWidth = Math.max(2, slot * 0.68);
  const scale = (PLOT_BOTTOM - PLOT_TOP) / max;
  // Rótulos del eje X cada n barras para que no se encimen.
  const every = Math.max(1, Math.ceil(categories.length / 8));

  return (
    <div className={cn('space-y-3', className)}>
      <svg
        role="img"
        aria-label={summary}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full overflow-visible"
      >
        {[0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = PLOT_BOTTOM - (PLOT_BOTTOM - PLOT_TOP) * ratio;
          return (
            <line
              key={ratio}
              x1={PLOT_LEFT}
              x2={PLOT_RIGHT}
              y1={y}
              y2={y}
              className="stroke-border"
              strokeDasharray="2 4"
              strokeWidth={1}
            />
          );
        })}
        <text
          x={PLOT_RIGHT}
          y={PLOT_TOP - 2}
          textAnchor="end"
          className="fill-text-3 font-mono text-[10px]"
        >
          {formatValue(max)}
        </text>
        <line
          x1={PLOT_LEFT}
          x2={PLOT_RIGHT}
          y1={PLOT_BOTTOM}
          y2={PLOT_BOTTOM}
          className="stroke-text-3"
          strokeWidth={1}
        />
        {categories.map((category, index) => {
          const x = PLOT_LEFT + index * slot + (slot - barWidth) / 2;
          let y = PLOT_BOTTOM;
          return (
            <g key={category.id}>
              {series.map((s) => {
                const value = valueOf(category.id, s.id);
                if (value === 0) return null;
                const h = Math.max(1, value * scale);
                y -= h;
                return (
                  <rect
                    key={s.id}
                    x={x}
                    y={y}
                    width={barWidth}
                    height={h}
                    className={tones[s.tone].fill}
                  >
                    <title>{`${category.label} · ${s.label}: ${formatValue(value)}`}</title>
                  </rect>
                );
              })}
              {index % every === 0 ? (
                <text
                  x={x + barWidth / 2}
                  y={PLOT_BOTTOM + 16}
                  textAnchor="middle"
                  className="fill-text-3 font-mono text-[10px]"
                >
                  {category.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {series.map((s) => (
            <li key={s.id} className="flex items-center gap-2 font-mono text-xs text-text-2">
              <span aria-hidden className={cn('size-2.5', tones[s.tone].swatch)} />
              {s.label}
            </li>
          ))}
        </ul>
        <button
          type="button"
          aria-expanded={showTable}
          aria-controls={tableId}
          onClick={() => {
            setShowTable((v) => !v);
          }}
          className="font-mono text-xs text-amber-text underline-offset-4 hover:underline"
        >
          {showTable ? hideTableLabel : showTableLabel}
        </button>
      </div>

      <div id={tableId} className={showTable ? 'overflow-x-auto border border-border' : 'sr-only'}>
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">{tableCaption}</caption>
          <thead>
            <tr className="border-b border-border bg-inset">
              <th scope="col" className="label-mono px-3 py-2 font-normal text-text-3">
                {categoryHeader}
              </th>
              {series.map((s) => (
                <th
                  key={s.id}
                  scope="col"
                  className="label-mono px-3 py-2 text-right font-normal text-text-3"
                >
                  {s.label}
                </th>
              ))}
              <th scope="col" className="label-mono px-3 py-2 text-right font-normal text-text-3">
                {totalHeader}
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map(({ category, total }) => (
              <tr key={category.id} className="border-b border-border last:border-b-0">
                <th scope="row" className="px-3 py-1.5 font-mono text-xs font-normal">
                  {category.label}
                </th>
                {series.map((s) => (
                  <td key={s.id} className="px-3 py-1.5 text-right font-mono text-xs tabular-nums">
                    {formatValue(valueOf(category.id, s.id))}
                  </td>
                ))}
                <td className="px-3 py-1.5 text-right font-mono text-xs tabular-nums">
                  {formatValue(total)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {paged && pages > 1 ? (
          <Pager
            page={currentPage}
            pages={pages}
            onPage={setTablePage}
            label={tablePager.label}
            labels={{
              prev: tablePager.prev,
              next: tablePager.next,
              status: tablePager.status(currentPage, pages),
            }}
            className="border-t border-border px-3 py-2"
          />
        ) : null}
      </div>
    </div>
  );
}
