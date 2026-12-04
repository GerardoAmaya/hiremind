import { cn } from '../cn';

export interface SignalBarsProps {
  /** Quién habla: ámbar = entrevistador, cian = candidato. */
  readonly tone?: 'amber' | 'candidate';
  /** Animadas (voz activa) o quietas. Con prefers-reduced-motion quedan quietas. */
  readonly active?: boolean;
  readonly bars?: number;
  readonly className?: string | undefined;
}

/**
 * Barras de señal de voz decorativas (aria-hidden): alturas escalonadas que "respiran" con CSS
 * (hm-bars en base.css, retrasos por nth-child, sin estilos inline). El estado real de la voz va
 * siempre en texto al lado.
 */
export function SignalBars({
  tone = 'amber',
  active = true,
  bars = 14,
  className,
}: SignalBarsProps) {
  return (
    <span
      aria-hidden
      className={cn(
        'hm-bars inline-flex h-6 items-end gap-[3px]',
        active && 'hm-bars-live',
        tone === 'amber' ? 'text-amber-text' : 'text-candidate',
        className,
      )}
    >
      {Array.from({ length: bars }, (_, i) => (
        <span key={i} className="block w-[3px] bg-current" />
      ))}
    </span>
  );
}
