import { cn } from '../cn';

export interface SignalLockProps {
  /** Tono de la señal: cian (candidato) o ámbar (empresa). */
  readonly tone?: 'candidate' | 'amber';
  readonly className?: string | undefined;
}

const toneClass = {
  candidate: 'border-candidate text-candidate',
  amber: 'border-amber text-amber-text',
} as const;

/**
 * Momento de confirmación: tres marcos que se cierran sobre la marca (como un radar que fija el
 * objetivo) y una palomita que se dibuja. Solo CSS (hm-signal-lock / hm-signal-check en base.css):
 * sin atributos style y quieto con prefers-reduced-motion. Decorativo: el texto va aparte.
 */
export function SignalLock({ tone = 'candidate', className }: SignalLockProps) {
  return (
    <span
      aria-hidden
      className={cn('relative inline-flex size-20 items-center justify-center', className)}
    >
      <span className="hm-signal-lock absolute inset-0">
        <span className={cn('absolute inset-0 border opacity-30', toneClass[tone])} />
        <span className={cn('absolute inset-2 border opacity-60', toneClass[tone])} />
        <span className={cn('absolute inset-4 border', toneClass[tone])} />
      </span>
      <svg viewBox="0 0 24 24" className={cn('relative size-7', toneClass[tone])} fill="none">
        <path
          className="hm-signal-check"
          d="M5 12.5l4.5 4.5L19 7.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="square"
        />
      </svg>
    </span>
  );
}
