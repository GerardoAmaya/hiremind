import { cn } from '../cn';
import { SegmentedMeter } from './segmented-meter';

export interface FitSignalProps {
  /** Habilidades del stack que aparecen en el perfil. */
  readonly matched: number;
  /** Tamaño del stack de la vacante (0: sin stack, el medidor se omite). */
  readonly total: number;
  /** Lectura completa para el medidor, p. ej. "3 de 5 tecnologías del stack". */
  readonly label: string;
  /** Texto corto visible junto al medidor, p. ej. "3/5 stack". */
  readonly short: string;
  /** Seniority del perfil frente al nivel de la vacante, ya traducida. */
  readonly seniority: string;
  readonly seniorityTone: 'pass' | 'amber' | 'muted';
  readonly compact?: boolean;
  readonly className?: string | undefined;
}

const seniorityClass = {
  pass: 'border-pass/50 text-pass',
  amber: 'border-amber/60 text-amber-text',
  muted: 'border-border text-text-2',
} as const;

/**
 * Señal de ajuste orientativa (heurística, sin IA): cuánto del stack aparece en el perfil y si
 * la seniority coincide con el nivel. Nunca solo color: medidor con etiqueta y texto visible.
 */
export function FitSignal({
  matched,
  total,
  label,
  short,
  seniority,
  seniorityTone,
  compact = false,
  className,
}: FitSignalProps) {
  const ratio = total === 0 ? 0 : matched / total;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-3 gap-y-1.5', className)}>
      {total > 0 ? (
        <span className="inline-flex items-center gap-2">
          <SegmentedMeter
            value={ratio}
            segments={compact ? 6 : 10}
            tone={ratio >= 0.6 ? 'pass' : ratio >= 0.3 ? 'amber' : 'muted'}
            label={label}
            className={compact ? 'w-14' : 'w-24'}
          />
          <span aria-hidden className="font-mono text-xs tabular-nums text-text-2">
            {short}
          </span>
        </span>
      ) : null}
      <span
        className={cn(
          'border px-1.5 py-0.5 font-mono text-[0.6875rem]',
          seniorityClass[seniorityTone],
        )}
      >
        {seniority}
      </span>
    </span>
  );
}
