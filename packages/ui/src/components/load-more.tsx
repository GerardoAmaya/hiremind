import { cn } from '../cn';
import { Button } from './button';
import { Skeleton } from './skeleton';

export interface LoadMoreLabels {
  /** Texto del botón ("Cargar más"). */
  readonly more: string;
  /** Texto del botón mientras carga. */
  readonly loading: string;
  /** Estado anunciado (aria-live): cuántas filas hay cargadas y si quedan más. */
  readonly status: string;
  /** Al llegar al final (opcional: sin él no se muestra nada al terminar). */
  readonly end?: string | undefined;
  /** Botón para reintentar tras un error. */
  readonly retry: string;
}

export interface LoadMoreProps {
  /** Filas ya cargadas en la lista. */
  readonly shown: number;
  readonly hasMore: boolean;
  readonly loading: boolean;
  /** Mensaje de error al pedir la página siguiente (ya traducido); null si no hay. */
  readonly error?: string | null | undefined;
  readonly onLoadMore: () => void;
  readonly labels: LoadMoreLabels;
  /** Total conocido (p. ej. de un resumen): enciende el medidor de avance. */
  readonly total?: number | undefined;
  /** Pegado bajo una lista con borde (sin borde superior). false: caja completa, suelta. */
  readonly attached?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Pie "Cargar más" de Mission Control para listas paginadas por cursor: línea de estado mono con
 * aria-live (anuncia cuántas filas hay tras cada carga), medidor de avance si se conoce el total
 * y botón con teclado nativo. El botón no se deshabilita al cargar (sigue enfocable): si la página
 * falla, el foco queda en "Reintentar"; si llega, la lista lo mueve a la primera fila nueva (ver
 * useCursorList en la web). `attached` (por defecto) lo pega bajo una lista con borde; sin él,
 * lleva borde completo para listas de tarjetas sueltas.
 */
export function LoadMore({
  shown,
  hasMore,
  loading,
  error,
  onLoadMore,
  labels,
  total,
  attached = true,
  className,
}: LoadMoreProps) {
  if (shown === 0 && !hasMore) return null;
  const ratio = total !== undefined && total > 0 ? Math.min(1, shown / total) : null;
  return (
    <div
      data-slot="load-more"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border border-dashed border-border bg-inset px-4 py-2.5',
        attached && 'border-t-0',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {ratio !== null ? (
          <span aria-hidden className="flex h-1.5 w-20 gap-[2px]">
            {Array.from({ length: 10 }, (_, i) => (
              <span
                key={i}
                className={cn(
                  'h-full flex-1',
                  i < Math.round(ratio * 10) ? 'bg-amber-mark' : 'bg-grid',
                )}
              />
            ))}
          </span>
        ) : null}
        <p role="status" aria-live="polite" className="font-mono text-xs text-text-3">
          {error ? (
            <span className="text-fail">{error}</span>
          ) : hasMore ? (
            labels.status
          ) : (
            (labels.end ?? labels.status)
          )}
        </p>
      </div>
      {hasMore || error ? (
        <Button
          variant="outline"
          size="sm"
          loading={loading}
          keepFocusWhileLoading
          onClick={onLoadMore}
        >
          {error ? labels.retry : loading ? labels.loading : labels.more}
          {!error && !loading ? <span aria-hidden>↓</span> : null}
        </Button>
      ) : null}
    </div>
  );
}

/** Filas de carga (decorativas) para el final de una lista mientras llega la página siguiente. */
export function SkeletonRows({
  rows = 3,
  className,
}: {
  rows?: number;
  className?: string | undefined;
}) {
  return (
    <div aria-hidden className={cn('space-y-px border-x border-border bg-border', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12" />
      ))}
    </div>
  );
}
