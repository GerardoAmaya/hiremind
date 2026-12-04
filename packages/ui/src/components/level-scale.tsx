import { cn } from '../cn';

export interface LevelScaleProps {
  /** Nivel alcanzado (1..steps); null = sin evidencia suficiente. */
  readonly level: number | null;
  /** Pasos de la escala (rúbricas: 4). */
  readonly steps?: number;
  /** Nombre accesible completo ("Claridad: nivel 3 de 4"). */
  readonly label: string;
  /** Texto corto bajo cada paso (Débil, Básico...). Opcional. */
  readonly stepLabels?: readonly string[] | undefined;
  /** Texto cuando no hay nivel ("Sin evidencia"). */
  readonly emptyText: string;
  readonly className?: string | undefined;
}

/**
 * Escala de niveles en escalones: cada paso es una celda, los alcanzados en ámbar y el actual con
 * borde y su número. El nivel siempre se lee como texto ("3/4"), nunca solo por color o altura.
 */
export function LevelScale({
  level,
  steps = 4,
  label,
  stepLabels,
  emptyText,
  className,
}: LevelScaleProps) {
  const current = level === null ? null : Math.min(steps, Math.max(1, Math.round(level)));
  return (
    <div role="img" aria-label={label} className={cn('flex items-end gap-3', className)}>
      <ol aria-hidden className="flex flex-1 items-end gap-1">
        {Array.from({ length: steps }, (_, i) => {
          const n = i + 1;
          const reached = current !== null && n <= current;
          const isCurrent = current === n;
          return (
            <li key={n} className="flex min-w-0 flex-1 flex-col gap-1">
              <span
                className={cn(
                  'flex h-6 items-center justify-center border font-mono text-[0.625rem] tabular-nums',
                  reached ? 'border-amber bg-amber/15' : 'border-border bg-inset',
                  isCurrent
                    ? 'bg-amber text-on-amber'
                    : reached
                      ? 'text-amber-text'
                      : 'text-text-3',
                )}
              >
                {n}
              </span>
              {stepLabels?.[i] ? (
                <span
                  className={cn(
                    'truncate text-center font-mono text-[0.625rem] uppercase tracking-[0.08em]',
                    isCurrent ? 'text-foreground' : 'text-text-3',
                  )}
                >
                  {stepLabels[i]}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
      <span
        aria-hidden
        className={cn(
          'shrink-0 font-mono text-sm tabular-nums',
          current === null ? 'text-text-3' : 'text-foreground',
          stepLabels ? 'pb-5' : undefined,
        )}
      >
        {current === null ? emptyText : `${current}/${steps}`}
      </span>
    </div>
  );
}
