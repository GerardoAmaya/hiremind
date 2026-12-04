import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface QuoteChipProps {
  /** Cita textual del candidato. Se pinta como texto, nunca como HTML. */
  readonly quote: string;
  /** Origen corto a la izquierda en mono (`src/app.ts:42`, `fila 3`, `03:12`). */
  readonly source?: ReactNode;
  /** Si se pasa, el chip es un botón (p. ej. "ir a la línea"). */
  readonly onSelect?: (() => void) | undefined;
  /** Texto para lectores de pantalla tras la cita ("Ir a la línea"). */
  readonly actionLabel?: string | undefined;
  /** Corta a dos líneas (por defecto). Con false se ve completa. */
  readonly clamp?: boolean;
  readonly className?: string | undefined;
}

/**
 * Chip de evidencia textual: borde cian (la voz del candidato), comillas tipográficas y origen
 * opcional. Con `onSelect` es un botón enfocable que lleva a la evidencia.
 */
export function QuoteChip({
  quote,
  source,
  onSelect,
  actionLabel,
  clamp = true,
  className,
}: QuoteChipProps) {
  const body = (
    <>
      {source !== undefined ? (
        <span className="shrink-0 font-mono text-candidate">{source}</span>
      ) : null}
      <span className={cn('min-w-0 text-code-foreground/90', clamp && 'line-clamp-2')}>
        “{quote}”
      </span>
      {onSelect && actionLabel ? <span className="sr-only">{actionLabel}</span> : null}
    </>
  );
  const base =
    'flex max-w-full items-baseline gap-2 border border-candidate/40 bg-code px-2 py-1 text-left text-xs';
  if (onSelect) {
    return (
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          base,
          'transition-colors duration-150 ease-hm-out hover:border-candidate',
          className,
        )}
      >
        {body}
      </button>
    );
  }
  return <span className={cn(base, className)}>{body}</span>;
}
