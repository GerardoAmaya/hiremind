import type { ReactNode } from 'react';
import { cn } from '../cn';

export type Speaker = 'interviewer' | 'candidate';

const speakerTone = {
  interviewer: { name: 'text-amber-text', bar: 'bg-amber' },
  candidate: { name: 'text-candidate', bar: 'bg-candidate' },
} as const;

export interface SpeakerLineProps {
  readonly speaker: Speaker;
  /** Nombre visible del hablante: el color nunca identifica solo. */
  readonly name: string;
  readonly children: ReactNode;
  /** Marca de tiempo opcional ("03:12"). */
  readonly time?: string | undefined;
  /** Texto provisional (subtítulo parcial): se atenúa y lleva cursor. */
  readonly pending?: boolean;
  /** Segmento que suena ahora (transcripción sincronizada). */
  readonly active?: boolean;
  /** Si se da, la línea es un botón (p. ej. saltar el audio a ese punto). */
  readonly onSelect?: (() => void) | undefined;
  /** Nombre accesible del botón cuando hay onSelect. */
  readonly selectLabel?: string | undefined;
  readonly className?: string;
}

/**
 * Línea de conversación: entrevistador en ámbar, candidato en cian. Se usa en los subtítulos en
 * vivo de la sala y en la transcripción sincronizada del reclutador.
 */
export function SpeakerLine({
  speaker,
  name,
  children,
  time,
  pending = false,
  active = false,
  onSelect,
  selectLabel,
  className,
}: SpeakerLineProps) {
  const tone = speakerTone[speaker];
  const body = (
    <>
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-0 left-0 w-0.5 transition-opacity duration-150',
          tone.bar,
          active ? 'opacity-100' : 'opacity-0',
        )}
      />
      <span className="flex items-baseline gap-3">
        <span className={cn('label-mono', tone.name)}>{name}</span>
        {time ? <span className="font-mono text-[0.6875rem] text-text-3">{time}</span> : null}
      </span>
      <span
        className={cn(
          'mt-1 block text-pretty text-left leading-relaxed',
          pending ? 'text-text-2' : 'text-foreground',
        )}
      >
        {children}
        {pending ? (
          <span aria-hidden className="ml-0.5 animate-hm-blink text-text-3">
            ▍
          </span>
        ) : null}
      </span>
    </>
  );
  const base = cn('relative block w-full py-2 pl-4 pr-2', active && 'bg-panel-raised', className);
  if (onSelect) {
    return (
      <button
        type="button"
        aria-label={selectLabel}
        aria-current={active ? 'true' : undefined}
        onClick={onSelect}
        className={cn(base, 'text-left transition-colors duration-150 hover:bg-panel-raised')}
      >
        {body}
      </button>
    );
  }
  return <div className={base}>{body}</div>;
}
