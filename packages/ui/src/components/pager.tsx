import { cn } from '../cn';
import { Button } from './button';

export interface PagerLabels {
  readonly prev: string;
  readonly next: string;
  /** Estado anunciado al cambiar de página ("Página 2 de 5 · 93 en total"). */
  readonly status: string;
}

export interface PagerProps {
  readonly page: number;
  readonly pages: number;
  readonly onPage: (page: number) => void;
  /** Nombre accesible del nav (qué lista pagina). */
  readonly label: string;
  readonly labels: PagerLabels;
  readonly tour?: string | undefined;
  readonly className?: string | undefined;
}

/** Total de páginas (al menos 1) para un total y un tamaño de página. */
export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

/**
 * Paginador compacto para tablas con total conocido (paginación por número de página): anterior,
 * siguiente y el estado anunciado con aria-live. Para listas por cursor, usar LoadMore.
 */
export function Pager({ page, pages, onPage, label, labels, tour, className }: PagerProps) {
  return (
    <nav
      aria-label={label}
      data-tour={tour}
      className={cn('flex flex-wrap items-center justify-between gap-3', className)}
    >
      <p aria-live="polite" className="font-mono text-xs text-text-3">
        {labels.status}
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => {
            onPage(page - 1);
          }}
        >
          <span aria-hidden>←</span> {labels.prev}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pages}
          onClick={() => {
            onPage(page + 1);
          }}
        >
          {labels.next} <span aria-hidden>→</span>
        </Button>
      </div>
    </nav>
  );
}
