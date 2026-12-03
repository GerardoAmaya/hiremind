import { cn } from '../cn';

const tones = {
  neutral: { box: 'border-border text-text-2', dot: 'bg-text-3' },
  amber: { box: 'border-amber/60 text-amber-text', dot: 'bg-amber' },
  candidate: { box: 'border-candidate/60 text-candidate', dot: 'bg-candidate' },
  pass: { box: 'border-pass/60 text-pass', dot: 'bg-pass' },
  fail: { box: 'border-fail/60 text-fail', dot: 'bg-fail' },
} as const;

export type StatusChipTone = keyof typeof tones;

export interface StatusChipProps {
  readonly tone: StatusChipTone;
  /** Texto obligatorio: el color nunca comunica solo. */
  readonly label: string;
  /** Pulso para estados en curso (se apaga con prefers-reduced-motion). */
  readonly live?: boolean | undefined;
  readonly className?: string | undefined;
}

/** Chip de estado (vacante, perfil, entrevista): testigo cuadrado + texto mono. */
export function StatusChip({ tone, label, live = false, className }: StatusChipProps) {
  const style = tones[tone];
  return (
    <span
      className={cn(
        'label-mono inline-flex h-6 items-center gap-2 whitespace-nowrap border px-2 leading-none',
        style.box,
        className,
      )}
    >
      <span aria-hidden className="relative inline-flex size-1.5">
        {live ? <span className={cn('absolute inset-0 animate-hm-ping', style.dot)} /> : null}
        <span className={cn('relative size-1.5', style.dot)} />
      </span>
      {label}
    </span>
  );
}
