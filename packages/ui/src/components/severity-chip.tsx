import { cn } from '../cn';

export interface SeverityChipProps {
  /** 0 informativa (sin segmentos, cian), 1 baja, 2 media, 3 alta. */
  readonly level: 0 | 1 | 2 | 3;
  /** Texto visible: la severidad nunca se comunica solo con color o barras. */
  readonly label: string;
  readonly className?: string | undefined;
}

const tones = {
  0: { box: 'border-candidate/50 text-candidate', on: 'bg-candidate' },
  1: { box: 'border-border text-text-2', on: 'bg-text-2' },
  2: { box: 'border-amber/60 text-amber-text', on: 'bg-amber' },
  3: { box: 'border-fail/60 text-fail', on: 'bg-fail' },
} as const;

/** Severidad de un hallazgo (falla sembrada, comentario de review): tres segmentos y el nombre. */
export function SeverityChip({ level, label, className }: SeverityChipProps) {
  const tone = tones[level];
  return (
    <span
      className={cn(
        'label-mono inline-flex h-6 items-center gap-2 whitespace-nowrap border px-2 leading-none',
        tone.box,
        className,
      )}
    >
      <span aria-hidden className="flex gap-px">
        {([1, 2, 3] as const).map((n) => (
          <span key={n} className={cn('h-2.5 w-1', n <= level ? tone.on : 'bg-border')} />
        ))}
      </span>
      {label}
    </span>
  );
}
