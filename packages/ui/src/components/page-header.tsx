import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface PageHeaderProps {
  /** Índice y sección, p. ej. "02 // Vacantes". */
  readonly eyebrow: string;
  readonly title: ReactNode;
  readonly lede?: ReactNode;
  /** Acciones a la derecha (botones, enlaces). */
  readonly actions?: ReactNode;
  readonly className?: string | undefined;
}

/** Cabecera de página de la consola: etiqueta mono ámbar, título condensado y acciones. */
export function PageHeader({ eyebrow, title, lede, actions, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        'flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between',
        className,
      )}
    >
      <div className="min-w-0 space-y-2">
        <p className="label-mono text-amber-text">{eyebrow}</p>
        <h1 className="text-balance font-condensed text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">
          {title}
        </h1>
        {lede ? <p className="max-w-2xl text-text-2">{lede}</p> : null}
      </div>
      {actions ? (
        <div data-tour="page-actions" className="flex shrink-0 flex-wrap gap-3">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
