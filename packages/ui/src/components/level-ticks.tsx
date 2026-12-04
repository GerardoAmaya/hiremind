import { cn } from '../cn';

export interface LevelTicksProps {
  /** Paso alcanzado, desde 1 (JUNIOR = 1, MID = 2, SENIOR = 3). */
  readonly level: number;
  readonly steps?: number;
  /** Texto visible del nivel ("Semi senior"): el nivel nunca se comunica solo con las marcas. */
  readonly text: string;
  readonly className?: string | undefined;
}

/**
 * Nivel compacto en marcas ascendentes (una por paso; las alcanzadas en ámbar), con el nombre del
 * nivel al lado. Pensado para filas densas: la altura creciente se lee de un vistazo.
 */
export function LevelTicks({ level, steps = 3, text, className }: LevelTicksProps) {
  const reached = Math.min(steps, Math.max(1, Math.round(level)));
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span aria-hidden className="hm-level-ticks inline-flex items-end gap-[3px]">
        {Array.from({ length: steps }, (_, i) => (
          <span
            key={i}
            data-on={i < reached ? '' : undefined}
            className="w-[3px] bg-border data-[on]:bg-amber-mark"
          />
        ))}
      </span>
      <span className="text-sm text-text-2">{text}</span>
    </span>
  );
}
