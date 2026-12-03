import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface RestrictedPanelProps {
  /** id del título (para aria-labelledby de la sección). */
  readonly id: string;
  readonly title: ReactNode;
  /** Marca de confidencialidad ("Solo reclutador", "Oculto al candidato"). */
  readonly badge: string;
  /** Una línea que explica quién lo ve y por qué. */
  readonly note?: ReactNode;
  readonly headingLevel?: 2 | 3;
  readonly children: ReactNode;
  readonly className?: string;
}

/** Candado dibujado en línea (sin emoji ni fuentes de íconos). */
export function LockGlyph({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      className={cn('size-3.5', className)}
    >
      <rect x="2.75" y="7" width="10.5" height="7.25" />
      <path d="M5 7V4.75a3 3 0 0 1 6 0V7" />
      <path d="M8 10v1.5" />
    </svg>
  );
}

/**
 * Sección confidencial: información que nunca llega al candidato (fallas sembradas, rúbrica,
 * puntos clave). Borde punteado ámbar, candado y una marca de texto: se reconoce aunque se lea en
 * escala de grises.
 */
export function RestrictedPanel({
  id,
  title,
  badge,
  note,
  headingLevel = 3,
  children,
  className,
}: RestrictedPanelProps) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section
      aria-labelledby={id}
      className={cn('relative border border-dashed border-amber/50 bg-panel', className)}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-dashed border-amber/40 px-5 py-3">
        <H id={id} className="label-mono flex items-center gap-2 text-text-2">
          <LockGlyph className="text-amber-text" />
          {title}
        </H>
        <span className="label-mono inline-flex h-6 items-center gap-1.5 border border-amber/60 bg-amber/10 px-2 leading-none text-amber-text">
          <LockGlyph className="size-3" />
          {badge}
        </span>
      </header>
      {note ? <p className="px-5 pt-3 text-xs text-text-3">{note}</p> : null}
      <div className="p-5">{children}</div>
    </section>
  );
}
