import { cn } from '../cn';

export interface CategoryMarkProps {
  /** Código corto de 2 a 3 letras ("ENG", "QA"). Decorativo: el nombre va en `label`. */
  readonly code: string;
  /** Nombre completo de la categoría, visible al lado del código. */
  readonly label: string;
  /** Oculta el nombre visible (queda para lectores de pantalla). */
  readonly compact?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Marca de categoría de un puesto: un código monoespaciado en un recuadro de esquinas abiertas
 * (lenguaje de HudFrame) y el nombre. Distingue categorías por texto, nunca solo por color.
 */
export function CategoryMark({ code, label, compact = false, className }: CategoryMarkProps) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span
        aria-hidden
        className="hm-category-mark relative inline-flex h-6 min-w-9 items-center justify-center px-1.5 font-mono text-[0.6875rem] font-medium text-amber-text"
      >
        {code}
      </span>
      <span className={cn('text-sm text-text-2', compact && 'sr-only')}>{label}</span>
    </span>
  );
}
