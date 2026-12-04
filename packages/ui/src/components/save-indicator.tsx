import { cn } from '../cn';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'locked';

export interface SaveIndicatorProps {
  readonly state: SaveState;
  /** Texto ya traducido ("Guardado 14:03:12", "Guardando…"). */
  readonly label: string;
  readonly className?: string | undefined;
}

const glyph: Record<SaveState, { char: string; tone: string }> = {
  idle: { char: '○', tone: 'text-text-3' },
  dirty: { char: '●', tone: 'text-amber-text' },
  saving: { char: '■', tone: 'text-amber-text animate-hm-blink' },
  saved: { char: '✓', tone: 'text-pass' },
  error: { char: '!', tone: 'text-fail' },
  locked: { char: '■', tone: 'text-text-3' },
};

/**
 * Testigo de autoguardado en mono: glifo + texto. Región polite para que el lector anuncie
 * "guardado" o "error al guardar" sin interrumpir la escritura.
 */
export function SaveIndicator({ state, label, className }: SaveIndicatorProps) {
  const g = glyph[state];
  return (
    <span
      role="status"
      aria-live="polite"
      data-state={state}
      className={cn('inline-flex items-center gap-2 font-mono text-xs text-text-2', className)}
    >
      <span aria-hidden className={g.tone}>
        {g.char}
      </span>
      <span className={state === 'error' ? 'text-fail' : undefined}>{label}</span>
    </span>
  );
}
