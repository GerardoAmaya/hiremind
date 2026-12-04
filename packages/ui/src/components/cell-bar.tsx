import { cn } from '../cn';

export interface CellBarProps {
  /** Celdas llenas (se recorta a 0..cells). */
  readonly filled: number;
  readonly cells: number;
  readonly orientation?: 'horizontal' | 'vertical';
  readonly tone?: 'amber' | 'candidate' | 'pass' | 'fail' | 'muted';
  /** Si se da, la barra se anuncia (role=img); si no, es decorativa (el dato va en texto aparte). */
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}

const tones = {
  amber: 'bg-amber',
  candidate: 'bg-candidate',
  pass: 'bg-pass',
  fail: 'bg-fail',
  muted: 'bg-text-3',
} as const;

/**
 * Barra de celdas discretas (tamaños de commit, conteos). Sin anchos ni alturas dinámicas: cada
 * celda es un elemento con clase (CSP sin estilos inline). En vertical crece de abajo hacia arriba.
 */
export function CellBar({
  filled,
  cells,
  orientation = 'horizontal',
  tone = 'amber',
  label,
  className,
}: CellBarProps) {
  const n = Math.min(cells, Math.max(0, Math.round(filled)));
  const vertical = orientation === 'vertical';
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        'flex gap-px',
        vertical ? 'h-full w-full flex-col-reverse' : 'h-2 w-full',
        className,
      )}
    >
      {Array.from({ length: cells }, (_, i) => (
        <span key={i} className={cn('flex-1', i < n ? tones[tone] : 'bg-grid')} />
      ))}
    </span>
  );
}
