import { cn } from '../cn';

export interface SegmentedMeterProps {
  /** Valor entre 0 y 1. */
  readonly value: number;
  readonly segments?: number;
  readonly tone?: 'amber' | 'brand' | 'candidate' | 'pass' | 'fail' | 'muted';
  readonly label: string;
  readonly className?: string;
  /** Los segmentos llenos se encienden en cascada al montar (se apaga con movimiento reducido).
   * El retraso inicial se ajusta con la variable CSS --hm-meter-delay. */
  readonly animate?: boolean;
}

const tones = {
  amber: 'bg-amber-mark',
  // Acento de la empresa (solo careers, dentro de [data-careers-brand]).
  brand: 'bg-brand-mark',
  candidate: 'bg-candidate',
  pass: 'bg-pass',
  fail: 'bg-fail',
  muted: 'bg-text-3',
} as const;

/** Barra segmentada accesible (role=meter). El color nunca va solo: siempre hay etiqueta. */
export function SegmentedMeter({
  value,
  segments = 20,
  tone = 'amber',
  label,
  className,
  animate = false,
}: SegmentedMeterProps) {
  const clamped = Math.min(1, Math.max(0, value));
  const filled = Math.round(clamped * segments);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
      className={cn('flex h-2 gap-[3px]', animate && 'hm-meter-in', className)}
    >
      {Array.from({ length: segments }, (_, i) => (
        <span
          key={i}
          className={cn(
            'h-full flex-1 transition-colors duration-150',
            i < filled ? tones[tone] : 'bg-grid',
            animate && i < filled && 'hm-segment-in',
          )}
        />
      ))}
    </div>
  );
}
