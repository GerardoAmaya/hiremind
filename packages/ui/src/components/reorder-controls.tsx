import type { KeyboardEvent } from 'react';
import { cn } from '../cn';

export interface ReorderControlsProps {
  readonly index: number;
  readonly count: number;
  /** -1 sube, +1 baja. */
  readonly onMove: (delta: -1 | 1) => void;
  /** Textos ya traducidos ("Subir HU 2", "Bajar HU 2", "Arrastrar para reordenar"). */
  readonly upLabel: string;
  readonly downLabel: string;
  readonly handleLabel: string;
  readonly disabled?: boolean;
  /** ids de los botones (para devolverles el foco tras mover). */
  readonly upId?: string | undefined;
  readonly downId?: string | undefined;
  readonly className?: string | undefined;
}

const btn =
  'inline-flex size-7 items-center justify-center border border-border font-mono text-xs text-text-2 transition-colors duration-150 ease-hm-out hover:border-amber hover:text-amber-text disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-border disabled:hover:text-text-2';

/**
 * Controles de orden de una lista priorizada: asa de arrastre (el arrastre lo implementa la lista)
 * y botones subir/bajar como alternativa de teclado. En el asa, Alt+↑/↓ también mueve.
 */
export function ReorderControls({
  index,
  count,
  onMove,
  upLabel,
  downLabel,
  handleLabel,
  disabled = false,
  upId,
  downId,
  className,
}: ReorderControlsProps) {
  const first = index === 0;
  const last = index === count - 1;
  const onHandleKey = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (!event.altKey) return;
    if (event.key === 'ArrowUp' && !first) {
      event.preventDefault();
      onMove(-1);
    } else if (event.key === 'ArrowDown' && !last) {
      event.preventDefault();
      onMove(1);
    }
  };
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <span
        role="img"
        tabIndex={disabled ? -1 : 0}
        aria-label={handleLabel}
        title={handleLabel}
        onKeyDown={disabled ? undefined : onHandleKey}
        className={cn(
          'inline-flex h-7 w-5 items-center justify-center text-text-3',
          disabled ? 'cursor-default' : 'cursor-grab hover:text-amber-text active:cursor-grabbing',
        )}
      >
        <svg aria-hidden viewBox="0 0 8 14" className="h-3.5 w-2" fill="currentColor">
          {[1, 5, 9, 13].map((y) =>
            [1.5, 6.5].map((x) => (
              <rect key={`${x}-${y}`} x={x - 1} y={y - 1} width="2" height="2" />
            )),
          )}
        </svg>
      </span>
      <button
        type="button"
        id={upId}
        className={btn}
        aria-label={upLabel}
        title={upLabel}
        disabled={disabled || first}
        onClick={() => {
          onMove(-1);
        }}
      >
        ↑
      </button>
      <button
        type="button"
        id={downId}
        className={btn}
        aria-label={downLabel}
        title={downLabel}
        disabled={disabled || last}
        onClick={() => {
          onMove(1);
        }}
      >
        ↓
      </button>
    </span>
  );
}
