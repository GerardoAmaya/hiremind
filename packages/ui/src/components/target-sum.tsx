import { cn } from '../cn';

export interface TargetSumProps {
  readonly total: number;
  readonly target: number;
  /** Etiqueta corta ("Suma de pesos"). */
  readonly label: string;
  /** Estado ya traducido ("Faltan 15", "Sobran 5", "Cuadra"). */
  readonly status: string;
  readonly unit?: string;
  readonly className?: string | undefined;
}

/**
 * Lectura grande de una suma que debe llegar a un objetivo (p. ej. pesos = 100). Ámbar mientras
 * falta, rojo si se pasa y verde al cuadrar; siempre con texto. Región polite.
 */
export function TargetSum({ total, target, label, status, unit = '', className }: TargetSumProps) {
  const state = total === target ? 'ok' : total > target ? 'over' : 'under';
  return (
    <div
      role="status"
      aria-live="polite"
      data-state={state}
      className={cn('flex flex-wrap items-baseline gap-x-3 gap-y-1', className)}
    >
      <span className="label-mono text-text-3">{label}</span>
      <span
        className={cn(
          'font-mono text-2xl font-medium tabular-nums',
          state === 'ok' && 'text-pass',
          state === 'over' && 'text-fail',
          state === 'under' && 'text-amber-text',
        )}
      >
        {total}
        <span className="text-sm text-text-3">
          /{target}
          {unit}
        </span>
      </span>
      <span
        className={cn(
          'font-mono text-xs',
          state === 'ok' ? 'text-pass' : state === 'over' ? 'text-fail' : 'text-amber-text',
        )}
      >
        <span aria-hidden className="mr-1">
          {state === 'ok' ? '✓' : state === 'over' ? '▲' : '▼'}
        </span>
        {status}
      </span>
    </div>
  );
}
