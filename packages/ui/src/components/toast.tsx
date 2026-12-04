import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '../cn';

const tones = {
  pass: { bar: 'bg-pass', tag: 'text-pass', label: 'OK' },
  fail: { bar: 'bg-fail', tag: 'text-fail', label: 'ERR' },
  info: { bar: 'bg-candidate', tag: 'text-candidate', label: 'INFO' },
  warn: { bar: 'bg-amber', tag: 'text-amber-text', label: 'WARN' },
} as const;

export type ToastTone = keyof typeof tones;

export interface ToastProps {
  /** null = sin aviso (la región viva sigue montada para que el lector anuncie el siguiente). */
  readonly toast: {
    readonly id: string;
    readonly tone: ToastTone;
    readonly title: string;
    readonly body?: ReactNode;
  } | null;
  /** Nombre accesible del botón de cerrar ("Cerrar aviso"). */
  readonly dismissLabel: string;
  readonly onDismiss: () => void;
  /** Cierre automático en ms (0 = solo manual). Se pausa con el puntero o el foco encima. */
  readonly durationMs?: number | undefined;
  readonly className?: string | undefined;
}

/**
 * Aviso flotante (toast) en la esquina inferior: barra de color + prefijo mono (el color nunca
 * comunica solo). La región `status` está siempre montada, así el lector anuncia cada aviso nuevo.
 * Se cierra con el botón o solo tras `durationMs`, y el tiempo se pausa mientras el puntero o el
 * foco están encima. La entrada usa animate-hm-rise (se apaga con prefers-reduced-motion).
 */
export function Toast({
  toast,
  dismissLabel,
  onDismiss,
  durationMs = 8000,
  className,
}: ToastProps) {
  const [paused, setPaused] = useState(false);
  const id = toast?.id;

  useEffect(() => {
    if (!id || paused || durationMs <= 0) return;
    const timer = setTimeout(onDismiss, durationMs);
    return () => {
      clearTimeout(timer);
    };
  }, [id, paused, durationMs, onDismiss]);

  const style = toast ? tones[toast.tone] : null;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn(
        'pointer-events-none fixed inset-x-4 bottom-4 z-40 flex justify-end sm:inset-x-auto sm:right-6 sm:bottom-6',
        className,
      )}
    >
      {toast && style ? (
        <div
          key={toast.id}
          onMouseEnter={() => {
            setPaused(true);
          }}
          onMouseLeave={() => {
            setPaused(false);
          }}
          onFocus={() => {
            setPaused(true);
          }}
          onBlur={() => {
            setPaused(false);
          }}
          className="pointer-events-auto relative flex w-full max-w-sm animate-hm-rise gap-3 border border-border bg-panel-raised py-3 pl-4 pr-2 text-sm shadow-hm-pop"
        >
          <span aria-hidden className={cn('absolute inset-y-0 left-0 w-[3px]', style.bar)} />
          <span className={cn('label-mono shrink-0 pt-px font-medium', style.tag)}>
            {style.label}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium">{toast.title}</p>
            {toast.body ? <div className="text-text-2">{toast.body}</div> : null}
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={dismissLabel}
            className="flex size-7 shrink-0 items-center justify-center text-text-3 transition-colors hover:bg-panel hover:text-foreground"
          >
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="square"
              className="size-3.5"
            >
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
      ) : null}
    </div>
  );
}
