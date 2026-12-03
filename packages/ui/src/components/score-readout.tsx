import { cn } from '../cn';
import { SegmentedMeter } from './segmented-meter';

export interface ScoreReadoutProps {
  /** 0 a 100; null si no hay puntaje todavía. */
  readonly score: number | null;
  readonly label: string;
  /** Texto cuando no hay puntaje ("Sin evidencia", "Pendiente"). */
  readonly emptyText: string;
  readonly tone?: 'amber' | 'pass' | 'fail' | 'muted';
  readonly className?: string;
}

const numberTone = {
  amber: 'text-amber-text',
  pass: 'text-pass',
  fail: 'text-fail',
  muted: 'text-text-3',
} as const;

/** Puntaje 0-100 grande en condensada, con su barra segmentada (role=meter). */
export function ScoreReadout({
  score,
  label,
  emptyText,
  tone = 'amber',
  className,
}: ScoreReadoutProps) {
  return (
    <div className={cn('space-y-3', className)}>
      <p className="label-mono text-text-3">{label}</p>
      <p className="flex items-baseline gap-2">
        {score === null ? (
          <span className="font-condensed text-3xl font-medium text-text-3">{emptyText}</span>
        ) : (
          <>
            <span
              className={cn(
                'font-condensed text-7xl font-semibold leading-none tabular-nums',
                numberTone[tone],
              )}
            >
              {Math.round(score)}
            </span>
            <span className="font-mono text-sm text-text-3">/ 100</span>
          </>
        )}
      </p>
      <SegmentedMeter
        label={label}
        value={score === null ? 0 : score / 100}
        tone={score === null ? 'muted' : tone}
      />
    </div>
  );
}
