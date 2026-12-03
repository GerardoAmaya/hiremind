import { cn } from '../cn';

export interface DifficultyTagProps {
  /** 1 sencilla, 2 media, 3 abierta. */
  readonly level: 1 | 2 | 3;
  /** Texto visible: la dificultad nunca se comunica solo con las barras. */
  readonly label: string;
  readonly className?: string | undefined;
}

/** Etiqueta de dificultad: tres barras ascendentes (decorativas) y el nombre en mono. */
export function DifficultyTag({ level, label, className }: DifficultyTagProps) {
  return (
    <span
      className={cn(
        'label-mono inline-flex h-6 items-center gap-2 border border-amber/60 px-2 leading-none text-amber-text',
        className,
      )}
    >
      <span aria-hidden className="flex items-end gap-px">
        {([1, 2, 3] as const).map((bar) => (
          <span
            key={bar}
            className={cn(
              'w-1',
              bar === 1 ? 'h-1.5' : bar === 2 ? 'h-2.5' : 'h-3.5',
              bar <= level ? 'bg-amber' : 'bg-border',
            )}
          />
        ))}
      </span>
      {label}
    </span>
  );
}
