import { cn } from '../cn';

export interface BalanceCheckProps {
  readonly debit: number;
  readonly credit: number;
  /** Formatea un monto (moneda, separadores). */
  readonly format: (amount: number) => string;
  /** Textos ya traducidos. */
  readonly labels: {
    readonly debit: string;
    readonly credit: string;
    readonly balanced: string;
    /** "Descuadre de {monto}" ya armado por quien llama. */
    readonly unbalanced: (difference: string) => string;
  };
  /** compact: una línea para cada asiento; full: el total con Debe y Haber en grande. */
  readonly size?: 'compact' | 'full';
  /** Tolerancia de redondeo (unidades de la moneda). */
  readonly tolerance?: number;
  readonly className?: string | undefined;
}

/** ¿Cuadra? Compara en centavos para no arrastrar errores de coma flotante. */
export function isBalanced(debit: number, credit: number, tolerance = 0.005): boolean {
  return (
    Math.abs(Math.round(debit * 100) - Math.round(credit * 100)) <= Math.round(tolerance * 100)
  );
}

/**
 * Testigo de partida doble: Debe, Haber y si cuadran. El estado va con glifo y texto (✓ / Δ), no
 * solo con color. En tamaño completo es una región polite: el lector anuncia cuando cuadra.
 */
export function BalanceCheck({
  debit,
  credit,
  format,
  labels,
  size = 'compact',
  tolerance = 0.005,
  className,
}: BalanceCheckProps) {
  const ok = isBalanced(debit, credit, tolerance);
  const empty = debit === 0 && credit === 0;
  const state = empty ? 'empty' : ok ? 'ok' : 'off';
  const difference = format(Math.abs(debit - credit));
  const verdict = (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 font-mono text-xs',
        state === 'ok' && 'text-pass',
        state === 'off' && 'text-fail',
        state === 'empty' && 'text-text-3',
      )}
    >
      <span aria-hidden>{state === 'off' ? 'Δ' : state === 'ok' ? '✓' : '○'}</span>
      {state === 'off' ? labels.unbalanced(difference) : labels.balanced}
    </span>
  );
  if (size === 'compact') {
    return (
      <span data-state={state} className={cn('inline-flex items-center', className)}>
        {verdict}
      </span>
    );
  }
  return (
    <div
      role="status"
      aria-live="polite"
      data-state={state}
      className={cn(
        'grid grid-cols-2 gap-px border bg-border sm:grid-cols-[1fr_1fr_minmax(0,1.4fr)]',
        state === 'off' ? 'border-fail/60' : state === 'ok' ? 'border-pass/50' : 'border-border',
        className,
      )}
    >
      {(
        [
          ['debit', debit],
          ['credit', credit],
        ] as const
      ).map(([key, value]) => (
        <div key={key} className="space-y-0.5 bg-panel px-4 py-2.5">
          <p className="label-mono text-text-3">{labels[key]}</p>
          <p className="text-right font-mono text-lg tabular-nums text-foreground">
            {format(value)}
          </p>
        </div>
      ))}
      <div className="col-span-2 flex items-center bg-panel px-4 py-2.5 sm:col-span-1">
        {verdict}
      </div>
    </div>
  );
}
