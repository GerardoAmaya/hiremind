import type { ReactNode } from 'react';
import { cn } from '../cn';

export type EvidenceChipTone = 'candidate' | 'amber' | 'neutral';

export interface EvidenceChipProps {
  /** Código corto del tipo en mono ("VOZ", "TEST", "REV"...), ya traducido. */
  readonly kind: string;
  /** Texto principal (cita, criterio, título del comentario). Siempre texto, nunca HTML. */
  readonly children: ReactNode;
  /** Origen a la derecha (`03:12`, `HU-1 · C2`). */
  readonly source?: ReactNode;
  /** Las citas del candidato van en cian; lo demás en ámbar. */
  readonly tone?: EvidenceChipTone;
  readonly quoted?: boolean;
  readonly onSelect?: (() => void) | undefined;
  /** Con `href` es un enlace (otra página, p. ej. el informe completo desde la comparación). */
  readonly href?: string | undefined;
  /** Texto para lectores de pantalla ("Ir a la evidencia en la conductual"). */
  readonly actionLabel?: string | undefined;
  readonly className?: string | undefined;
}

const toneClass: Record<EvidenceChipTone, { box: string; kind: string }> = {
  candidate: { box: 'border-candidate/40 hover:border-candidate', kind: 'text-candidate' },
  amber: { box: 'border-amber/40 hover:border-amber', kind: 'text-amber-text' },
  neutral: { box: 'border-border hover:border-text-3', kind: 'text-text-3' },
};

/** Clases para el destino de una evidencia: enfocable con un borde ámbar visible al llegar. */
export const evidenceTargetClass =
  'scroll-mt-24 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-amber';

/**
 * Chip de evidencia del informe: tipo en mono, texto y origen. Con `onSelect` es un botón que
 * lleva al ítem exacto (sección, pestaña, segundo de la grabación).
 */
export function EvidenceChip({
  kind,
  children,
  source,
  tone = 'amber',
  quoted = false,
  onSelect,
  href,
  actionLabel,
  className,
}: EvidenceChipProps) {
  const style = toneClass[tone];
  const body = (
    <>
      <span className={cn('label-mono shrink-0', style.kind)}>{kind}</span>
      <span className="min-w-0 line-clamp-2 text-text-2">
        {quoted ? '“' : null}
        {children}
        {quoted ? '”' : null}
      </span>
      {source !== undefined ? (
        <span className="ml-auto shrink-0 font-mono tabular-nums text-text-3">{source}</span>
      ) : null}
      {(onSelect || href) && actionLabel ? <span className="sr-only">{actionLabel}</span> : null}
    </>
  );
  const base = cn(
    'flex w-full max-w-full items-baseline gap-2 border bg-inset px-2 py-1.5 text-left text-xs',
    style.box,
  );
  const arrow = (
    <span
      aria-hidden
      className="shrink-0 font-mono text-text-3 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
    >
      →
    </span>
  );
  if (href !== undefined) {
    return (
      <a
        href={href}
        className={cn(base, 'group transition-colors duration-150 ease-hm-out', className)}
      >
        {body}
        {arrow}
      </a>
    );
  }
  if (onSelect) {
    return (
      <button
        type="button"
        onClick={onSelect}
        className={cn(base, 'group transition-colors duration-150 ease-hm-out', className)}
      >
        {body}
        {arrow}
      </button>
    );
  }
  return <span className={cn(base, className)}>{body}</span>;
}
