import { cn } from '../cn';

/** 125 -> "02:05". Los negativos cuentan como cero. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(s / 60);
  const seconds = s % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export interface CountdownClockProps {
  /** Segundos restantes; null mientras no se conoce. */
  readonly seconds: number | null;
  /** Desde cuántos segundos se muestra el aviso (tono ámbar y etiqueta). */
  readonly warnAt?: number;
  /** Nombre accesible, p. ej. "Tiempo restante". */
  readonly label: string;
  /** Texto del aviso, p. ej. "Último minuto". */
  readonly warnLabel?: string;
  /** md: barra de la sala; xl: protagonista de la pantalla (reto de código). */
  readonly size?: 'md' | 'xl';
  readonly className?: string;
}

/**
 * Reloj de cuenta regresiva en mono tabular. role="timer" no se anuncia en cada segundo; el aviso
 * es texto visible (no solo color) y su región sí se anuncia una vez.
 */
export function CountdownClock({
  seconds,
  warnAt = 60,
  label,
  warnLabel,
  size = 'md',
  className,
}: CountdownClockProps) {
  const warn = seconds !== null && seconds <= warnAt;
  return (
    <span
      className={cn(
        'inline-flex gap-3',
        size === 'xl' ? 'flex-col items-start' : 'items-baseline',
        className,
      )}
    >
      <span
        role="timer"
        aria-label={label}
        className={cn(
          'font-mono tabular-nums leading-none transition-colors duration-200',
          size === 'xl' ? 'text-6xl font-medium tracking-tight sm:text-7xl' : 'text-2xl',
          warn ? 'text-amber-text' : 'text-foreground',
        )}
      >
        {seconds === null ? '--:--' : formatClock(seconds)}
      </span>
      <span aria-live="polite" className="label-mono text-amber-text">
        {warn && warnLabel ? warnLabel : null}
      </span>
    </span>
  );
}
