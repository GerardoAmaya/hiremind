import { cn } from '../cn';

export interface FunnelStage {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  /** Texto de la conversión desde la etapa anterior ("42 %"), ya formateado. */
  readonly rate?: string | undefined;
}

export interface FunnelBarsProps {
  readonly stages: readonly FunnelStage[];
  readonly formatValue: (value: number) => string;
  /** Nombre accesible de la figura (la lista con los mismos datos queda para lectores). */
  readonly label: string;
  readonly className?: string | undefined;
}

const WIDTH = 100;

/**
 * Embudo horizontal: una barra por etapa proporcional a la primera, con el valor y la conversión
 * desde la anterior en texto (nunca solo por longitud o color). Barras en SVG (atributos, sin
 * estilos inline: CSP estricta); la primera en ámbar, el resto en cian (el candidato avanzando).
 */
export function FunnelBars({ stages, formatValue, label, className }: FunnelBarsProps) {
  const base = Math.max(1, stages[0]?.value ?? 0);
  return (
    <ol aria-label={label} className={cn('space-y-3', className)}>
      {stages.map((stage, index) => {
        const ratio = Math.min(1, Math.max(0, stage.value / base));
        return (
          <li
            key={stage.id}
            className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]"
          >
            <span className="min-w-0 truncate text-sm text-text-2">{stage.label}</span>
            <span className="flex min-w-0 items-center gap-3">
              <svg
                aria-hidden
                viewBox={`0 0 ${String(WIDTH)} 8`}
                preserveAspectRatio="none"
                className="h-2.5 min-w-0 flex-1"
              >
                {/* Pista visible sobre el fondo de la página (inset = fondo: en oscuro no se veía). */}
                <rect x={0} y={0} width={WIDTH} height={8} className="fill-border" />
                <rect
                  x={0}
                  y={0}
                  width={stage.value > 0 ? Math.max(0.75, ratio * WIDTH) : 0}
                  height={8}
                  className={index === 0 ? 'fill-amber-mark' : 'fill-candidate'}
                />
              </svg>
              <span className="w-14 text-right font-mono text-sm tabular-nums text-foreground">
                {formatValue(stage.value)}
              </span>
              <span className="w-12 text-right font-mono text-xs tabular-nums text-text-3">
                {stage.rate ?? ''}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
