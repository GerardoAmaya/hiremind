import { cn } from '../cn';
import { SegmentedMeter } from './segmented-meter';
import type { StatusChipTone } from './status-chip';

export interface PipelineLane {
  readonly id: string;
  readonly label: string;
  /** Conteo del carril; null mientras se desconoce (se muestra "—", nunca un 0 engañoso). */
  readonly count: number | null;
  readonly tone: StatusChipTone;
  /** Detalle corto bajo la etiqueta (qué estados agrupa). */
  readonly detail?: string | undefined;
}

export interface PipelineStripProps {
  readonly lanes: readonly PipelineLane[];
  /** Carril filtrado o null para todos. */
  readonly selected: string | null;
  readonly onSelect: (id: string | null) => void;
  /** Nombre accesible del grupo de filtros. */
  readonly label: string;
  /** Texto para el medidor de cada carril, p. ej. (lane) => "3 de 10". */
  readonly shareLabel: (lane: PipelineLane & { count: number }, total: number) => string;
  readonly className?: string | undefined;
}

const toneMeter = {
  neutral: 'muted',
  amber: 'amber',
  candidate: 'candidate',
  pass: 'pass',
  fail: 'fail',
} as const;

const toneText = {
  neutral: 'text-text-2',
  amber: 'text-amber-text',
  candidate: 'text-candidate',
  pass: 'text-pass',
  fail: 'text-fail',
} as const;

/**
 * Franja tipo kanban: un carril por fase con su conteo y su peso sobre el total. Cada carril es un
 * botón conmutable (aria-pressed) que filtra la lista; pulsar de nuevo quita el filtro.
 */
export function PipelineStrip({
  lanes,
  selected,
  onSelect,
  label,
  shareLabel,
  className,
}: PipelineStripProps) {
  const total = lanes.reduce((sum, lane) => sum + (lane.count ?? 0), 0);
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-3 lg:grid-cols-5',
        className,
      )}
    >
      {lanes.map((lane, index) => {
        const pressed = selected === lane.id;
        return (
          <button
            key={lane.id}
            type="button"
            aria-pressed={pressed}
            onClick={() => {
              onSelect(pressed ? null : lane.id);
            }}
            className={cn(
              'group relative flex flex-col gap-3 bg-panel p-4 text-left transition-colors duration-150',
              'hover:bg-panel-raised',
              pressed && 'bg-panel-raised',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'absolute inset-x-0 top-0 h-0.5',
                pressed ? 'bg-amber' : 'bg-transparent group-hover:bg-border',
              )}
            />
            <span className="flex items-center justify-between gap-2">
              <span className={cn('label-mono', toneText[lane.tone])}>
                <span aria-hidden className="text-text-3">
                  {String(index + 1).padStart(2, '0')}{' '}
                </span>
                {lane.label}
              </span>
              <span aria-hidden className="font-mono text-xs text-text-3">
                {pressed ? '■' : '□'}
              </span>
            </span>
            <span className="font-condensed text-4xl font-semibold leading-none tabular-nums">
              {lane.count === null ? (
                <span aria-hidden className="text-text-3">
                  —
                </span>
              ) : (
                lane.count
              )}
            </span>
            {/* Dentro de un botón el medidor sería ruido: se oculta y su lectura va como texto. */}
            {lane.count === null ? (
              <span aria-hidden className="block">
                <SegmentedMeter value={0} segments={12} tone="muted" label="" />
              </span>
            ) : (
              <>
                <span aria-hidden className="block">
                  <SegmentedMeter
                    value={total === 0 ? 0 : lane.count / total}
                    segments={12}
                    tone={toneMeter[lane.tone]}
                    label={shareLabel({ ...lane, count: lane.count }, total)}
                  />
                </span>
                <span className="sr-only">{shareLabel({ ...lane, count: lane.count }, total)}</span>
              </>
            )}
            {lane.detail ? (
              <span className="truncate font-mono text-[0.6875rem] text-text-3">{lane.detail}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
