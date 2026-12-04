import { cn } from '../cn';

export type VerdictBandTone = 'pass' | 'candidate' | 'amber' | 'fail';

export interface VerdictBand {
  readonly key: string;
  /** Nombre ya traducido ("Contratar"). */
  readonly label: string;
  /** Inicio inclusivo (0..100). */
  readonly min: number;
  /** Fin exclusivo (100 incluye el 100). */
  readonly max: number;
  readonly tone: VerdictBandTone;
}

export interface VerdictScaleProps {
  readonly bands: readonly VerdictBand[];
  /** Puntaje vigente 0..100; null si no hay. */
  readonly score: number | null;
  /** Banda elegida (resaltada). */
  readonly active?: string | null | undefined;
  /** Descripción accesible completa de la regla. */
  readonly label: string;
  readonly className?: string | undefined;
}

const CELLS = 50;

const fill: Record<VerdictBandTone, { on: string; dim: string; text: string }> = {
  pass: { on: 'bg-pass', dim: 'bg-pass/25', text: 'text-pass' },
  candidate: { on: 'bg-candidate', dim: 'bg-candidate/25', text: 'text-candidate' },
  amber: { on: 'bg-amber-mark', dim: 'bg-amber/25', text: 'text-amber-text' },
  fail: { on: 'bg-fail', dim: 'bg-fail/25', text: 'text-fail' },
};

/** Celda (0..CELLS-1) que contiene el puntaje. */
export function scoreCell(score: number): number {
  return Math.min(CELLS - 1, Math.max(0, Math.floor((score / 100) * CELLS)));
}

/**
 * Regla 0-100 de las bandas de veredicto: una pista por veredicto con su tramo permitido y una
 * columna marcada donde cae el puntaje. Celdas con clases (sin anchos inline, CSP). La banda
 * activa se pinta completa y lleva su nombre en negrita; el color nunca va solo.
 */
export function VerdictScale({ bands, score, active, label, className }: VerdictScaleProps) {
  const marker = score === null ? null : scoreCell(score);
  return (
    <div role="img" aria-label={label} className={cn('space-y-1.5', className)}>
      {bands.map((band) => {
        const tone = fill[band.tone];
        const isActive = band.key === active;
        return (
          <div
            key={band.key}
            data-active={isActive || undefined}
            className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-3"
          >
            <span
              className={cn(
                'label-mono truncate',
                isActive ? cn('font-semibold', tone.text) : 'text-text-3',
              )}
            >
              {isActive ? '▸ ' : ''}
              {band.label}
            </span>
            <span
              aria-hidden
              className="grid h-2.5 grid-cols-[repeat(50,minmax(0,1fr))] gap-px bg-inset"
            >
              {Array.from({ length: CELLS }, (_, i) => {
                const at = (i / CELLS) * 100;
                const inside = at >= band.min && (at < band.max || band.max === 100);
                return (
                  <span
                    key={i}
                    className={cn(
                      'h-full',
                      inside ? (isActive ? tone.on : tone.dim) : 'bg-grid',
                      i === marker && 'bg-foreground',
                    )}
                  />
                );
              })}
            </span>
          </div>
        );
      })}
      <div
        aria-hidden
        className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-3 font-mono text-[0.625rem] text-text-3"
      >
        <span />
        {/* Cortes de las bandas en su columna real (celda = 2 puntos). */}
        <span className="grid grid-cols-[repeat(50,minmax(0,1fr))] tabular-nums">
          <span className="col-start-1 row-start-1">0</span>
          <span className="col-start-[23] row-start-1">45</span>
          <span className="col-start-[31] row-start-1">60</span>
          <span className="col-start-[38] row-start-1">75</span>
          <span className="col-start-[50] row-start-1 justify-self-end">100</span>
        </span>
      </div>
    </div>
  );
}
