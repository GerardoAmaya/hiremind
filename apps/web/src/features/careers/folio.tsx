import type { ReactNode } from 'react';
import { cn } from '@hiremind/ui';

/**
 * Folio de sección (01, 02… o FIN): mono pequeño al inicio de la línea superior de cada sección.
 * Las secciones de la página de empleos sí son una secuencia (índice del masthead), así que el
 * número informa. Decorativo para lectores: el h2 de al lado ya nombra la sección.
 */
export function Folio({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex items-center gap-2 font-mono text-folio uppercase tabular-nums text-text-2',
        className,
      )}
    >
      <span className="h-px w-4 bg-brand-mark" />
      {children}
    </span>
  );
}
