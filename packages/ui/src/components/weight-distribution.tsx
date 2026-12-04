import { cn } from '../cn';

export type DistributionTone = 'amber' | 'candidate' | 'text' | 'muted';

export interface DistributionPart {
  readonly key: string;
  readonly label: string;
  /** Entero 0..100. */
  readonly value: number;
  readonly tone: DistributionTone;
}

export interface WeightDistributionProps {
  readonly parts: readonly DistributionPart[];
  /** Descripción accesible completa (p. ej. "Conductual 20 %, Tests 30 %..."). */
  readonly label: string;
  readonly className?: string | undefined;
}

const fill: Record<DistributionTone, string> = {
  amber: 'bg-amber-mark',
  candidate: 'bg-candidate',
  text: 'bg-foreground/80',
  muted: 'bg-text-3',
};

/** Reparte 100 celdas entre las partes, en orden. Lo que excede de 100 se cuenta aparte. */
export function distributeCells(parts: readonly { value: number }[], total = 100) {
  const cells: (number | null)[] = [];
  parts.forEach((part, index) => {
    const n = Math.max(0, Math.round(part.value));
    for (let i = 0; i < n; i++) cells.push(index);
  });
  const overflow = Math.max(0, cells.length - total);
  const visible = cells.slice(0, total);
  while (visible.length < total) visible.push(null);
  return { cells: visible, overflow };
}

/**
 * Barra de 100 celdas (una por punto porcentual) para ver el reparto de pesos de un vistazo.
 * Sin anchos dinámicos ni estilos inline: cada celda es un elemento con clase de color (CSP).
 * Las celdas vacías muestran lo que falta; si se pasa de 100, el borde se pone en rojo.
 */
export function WeightDistribution({ parts, label, className }: WeightDistributionProps) {
  const { cells, overflow } = distributeCells(parts);
  const empty = cells.filter((cell) => cell === null).length;
  return (
    <div
      role="img"
      aria-label={label}
      data-state={overflow > 0 ? 'over' : empty > 0 ? 'under' : 'ok'}
      className={cn(
        'grid h-8 grid-cols-[repeat(100,minmax(0,1fr))] gap-px border border-border bg-inset p-1',
        'data-[state=over]:border-fail',
        className,
      )}
    >
      {cells.map((cell, index) => {
        const part = cell === null ? undefined : parts[cell];
        return (
          <span
            key={index}
            className={cn(
              'h-full',
              part ? fill[part.tone] : 'bg-grid',
              // Marca cada 10 %: una regla para leer la barra sin contar celdas.
              index % 10 === 0 && index > 0 && 'shadow-[-1px_0_0_var(--hm-text-3)]',
            )}
          />
        );
      })}
    </div>
  );
}
