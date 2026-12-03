import { cn } from '../cn';

export interface StepperStep {
  readonly id: string;
  readonly label: string;
}

export interface StepperProps {
  readonly steps: readonly StepperStep[];
  /** Índice del paso actual (0..n-1). */
  readonly current: number;
  /** Nombre accesible de la navegación de pasos. */
  readonly label: string;
  /** Si se da, los pasos ya completados se pueden revisitar. */
  readonly onSelect?: ((index: number) => void) | undefined;
  readonly className?: string | undefined;
}

/**
 * Indicador de pasos del asistente: 01 / 02 / 03 / 04 con barra de progreso segmentada.
 * El paso actual lleva aria-current="step"; el estado también se ve como texto (✓, ■, □).
 */
export function Stepper({ steps, current, label, onSelect, className }: StepperProps) {
  return (
    <nav aria-label={label} className={className}>
      <ol className="grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-4">
        {steps.map((step, index) => {
          const state = index < current ? 'done' : index === current ? 'current' : 'todo';
          const glyph = state === 'done' ? '✓' : state === 'current' ? '■' : '□';
          const content = (
            <>
              <span
                aria-hidden
                className={cn(
                  'absolute inset-x-0 top-0 h-0.5',
                  state === 'todo' ? 'bg-transparent' : 'bg-amber',
                )}
              />
              <span
                className={cn(
                  'label-mono flex items-center gap-2',
                  state === 'todo' ? 'text-text-3' : 'text-amber-text',
                )}
              >
                <span aria-hidden>{glyph}</span>
                {String(index + 1).padStart(2, '0')}
              </span>
              <span
                className={cn(
                  'mt-1 block truncate text-left text-sm',
                  state === 'current' ? 'text-foreground' : 'text-text-2',
                )}
              >
                {step.label}
              </span>
            </>
          );
          const base = 'relative block w-full bg-panel px-4 py-3';
          return (
            <li key={step.id} aria-current={state === 'current' ? 'step' : undefined}>
              {onSelect && state === 'done' ? (
                <button
                  type="button"
                  className={cn(base, 'hover:bg-panel-raised')}
                  onClick={() => {
                    onSelect(index);
                  }}
                >
                  {content}
                </button>
              ) : (
                <div className={base}>{content}</div>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
