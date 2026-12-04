import type { ReactNode } from 'react';
import { cn } from '../cn';

export type DiffLineKind = 'add' | 'del' | 'context';

export interface DiffLineRowProps {
  readonly kind: DiffLineKind;
  readonly oldLine: number | null;
  readonly newLine: number | null;
  /** Texto de la línea: se pinta como texto (nunca HTML). */
  readonly text: string;
  /** id del DOM para saltar a la línea. */
  readonly id?: string | undefined;
  /** Línea enfocada desde una evidencia o un comentario. */
  readonly highlighted?: boolean | undefined;
  /** Marca en el margen: la línea tiene un hilo de comentarios. */
  readonly marker?: ReactNode;
  /** Texto accesible del tipo de línea ("añadida", "borrada"). */
  readonly kindLabel?: string | undefined;
}

const kindStyle: Record<DiffLineKind, { row: string; sign: string; glyph: string }> = {
  add: { row: 'bg-pass/10', sign: 'text-pass', glyph: '+' },
  del: { row: 'bg-fail/10', sign: 'text-fail', glyph: '−' },
  context: { row: '', sign: 'text-code-foreground/40', glyph: ' ' },
};

/** Rejilla compartida por filas y cabeceras del diff (números viejo/nuevo, signo, código). */
export const DIFF_GRID = 'grid grid-cols-[3.25rem_3.25rem_1.5rem_minmax(0,1fr)]';

/**
 * Fila de un diff unificado estilo PR: números de línea viejo y nuevo, signo (+/−, que también
 * se anuncia) y el código en mono. Oscura en ambos temas como el editor.
 */
export function DiffLineRow({
  kind,
  oldLine,
  newLine,
  text,
  id,
  highlighted = false,
  marker,
  kindLabel,
}: DiffLineRowProps) {
  const style = kindStyle[kind];
  return (
    <div
      id={id}
      // Enfocable por programa (saltos desde evidencias), no en el orden de Tab.
      tabIndex={id ? -1 : undefined}
      data-kind={kind}
      data-highlighted={highlighted || undefined}
      className={cn(
        DIFF_GRID,
        'relative scroll-mt-24 font-mono text-[0.75rem] leading-5 focus-visible:outline-offset-[-2px]',
        style.row,
        highlighted && 'outline outline-1 -outline-offset-1 outline-amber',
      )}
    >
      {highlighted ? (
        <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-amber" />
      ) : null}
      <span className="select-none pr-2 text-right tabular-nums text-code-foreground/40">
        {oldLine ?? ''}
      </span>
      <span className="relative select-none pr-2 text-right tabular-nums text-code-foreground/55">
        {marker ? <span className="absolute left-1 top-0">{marker}</span> : null}
        {newLine ?? ''}
      </span>
      <span className={cn('select-none text-center', style.sign)}>
        <span aria-hidden>{style.glyph}</span>
        {kindLabel ? <span className="sr-only">{kindLabel}</span> : null}
      </span>
      <code className="whitespace-pre pr-4 text-code-foreground/90">{text || ' '}</code>
    </div>
  );
}

/** Cabecera de un hunk (`@@ -10,7 +10,9 @@ ...`). */
export function DiffHunkHeader({ header }: { header: string }) {
  return (
    <div
      className={cn(
        DIFF_GRID,
        'border-y border-code-foreground/10 bg-candidate/5 font-mono text-[0.6875rem] leading-6 text-candidate/80',
      )}
    >
      <span aria-hidden className="col-span-3 select-none text-center">
        ⋯
      </span>
      <span className="truncate pr-4">{header}</span>
    </div>
  );
}
