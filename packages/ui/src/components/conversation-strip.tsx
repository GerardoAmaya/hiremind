import type { KeyboardEvent, MouseEvent } from 'react';
import { cn } from '../cn';
import { formatClock } from './countdown-clock';
import type { Speaker } from './speaker-line';

export interface StripSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly speaker: Speaker;
}

export interface StripMarker {
  readonly ms: number;
  readonly label: string;
}

export interface ConversationStripProps {
  readonly segments: readonly StripSegment[];
  readonly durationMs: number;
  /** Posición actual de reproducción. */
  readonly positionMs: number;
  readonly onSeek: (ms: number) => void;
  /** Nombre accesible del control ("Línea de tiempo de la conversación"). */
  readonly label: string;
  /** Marcas de evidencia sobre la línea de tiempo. */
  readonly markers?: readonly StripMarker[];
  readonly disabled?: boolean;
  readonly className?: string;
}

const W = 1000;
const STEP_MS = 5_000;
const PAGE_MS = 30_000;

/**
 * Línea de tiempo de la conversación en dos carriles (entrevistador arriba en ámbar, candidato
 * abajo en cian) con cabezal de reproducción. Es un slider accesible: clic para saltar, flechas
 * ±5 s, Re Pág/Av Pág ±30 s, Inicio/Fin. Dibujado en SVG con atributos (sin estilos en línea, CSP).
 */
export function ConversationStrip({
  segments,
  durationMs,
  positionMs,
  onSeek,
  label,
  markers = [],
  disabled = false,
  className,
}: ConversationStripProps) {
  const total = Math.max(1, durationMs);
  const x = (ms: number) => (Math.min(total, Math.max(0, ms)) / total) * W;
  const clamp = (ms: number) => Math.min(total, Math.max(0, ms));

  const onClick = (event: MouseEvent<SVGSVGElement>) => {
    if (disabled) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    onSeek(clamp(((event.clientX - rect.left) / rect.width) * total));
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (disabled) return;
    const deltas: Record<string, number> = {
      ArrowRight: STEP_MS,
      ArrowUp: STEP_MS,
      ArrowLeft: -STEP_MS,
      ArrowDown: -STEP_MS,
      PageUp: PAGE_MS,
      PageDown: -PAGE_MS,
    };
    let next: number | null = null;
    if (event.key in deltas) next = positionMs + (deltas[event.key] ?? 0);
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = total;
    if (next === null) return;
    event.preventDefault();
    onSeek(clamp(next));
  };

  return (
    <svg
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(total / 1000)}
      aria-valuenow={Math.round(positionMs / 1000)}
      aria-valuetext={`${formatClock(positionMs / 1000)} / ${formatClock(total / 1000)}`}
      aria-disabled={disabled || undefined}
      viewBox={`0 0 ${W} 44`}
      preserveAspectRatio="none"
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={cn(
        'block h-11 w-full touch-manipulation bg-inset',
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
        className,
      )}
    >
      <line
        x1={0}
        x2={W}
        y1={22}
        y2={22}
        className="stroke-border"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      {segments.map((s, i) => (
        <rect
          key={i}
          x={x(s.startMs)}
          width={Math.max(1.5, x(s.endMs) - x(s.startMs))}
          y={s.speaker === 'interviewer' ? 6 : 25}
          height={13}
          className={s.speaker === 'interviewer' ? 'fill-amber-mark' : 'fill-candidate/80'}
        />
      ))}
      {markers.map((m, i) => (
        <rect
          key={`m${i}`}
          x={x(m.ms) - 1.5}
          width={3}
          y={0}
          height={4}
          className="fill-foreground"
        >
          <title>{m.label}</title>
        </rect>
      ))}
      <line
        x1={x(positionMs)}
        x2={x(positionMs)}
        y1={0}
        y2={44}
        className="stroke-foreground"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
