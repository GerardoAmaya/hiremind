import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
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

// ---------------------------------------------------------------------------------------------
// Sistema global de avisos: proveedor + hook useToasts(). Apilables (máx. 4 visibles), con ícono
// por tono junto a la etiqueta mono, barra delgada de tiempo y acción opcional.
// ---------------------------------------------------------------------------------------------

export const MAX_VISIBLE_TOASTS = 4;
const DEFAULT_DURATION_MS = 6000;

export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface ToastInput {
  readonly tone: ToastTone;
  readonly title: string;
  readonly body?: ReactNode;
  /** Botón opcional ("Reintentar"). Un error con acción no se cierra solo. */
  readonly action?: ToastAction;
  /** Cierre automático en ms (0 = solo manual). Por defecto 6 s. */
  readonly durationMs?: number;
}

interface ToastEntry extends ToastInput {
  readonly id: string;
}

export interface ToastApi {
  /** Muestra un aviso y devuelve su id (para `dismiss`). */
  readonly push: (input: ToastInput) => string;
  readonly dismiss: (id: string) => void;
}

const NOOP_API: ToastApi = { push: () => '', dismiss: () => undefined };
const ToastContext = createContext<ToastApi>(NOOP_API);

/** Hook del sistema de avisos. Fuera de un ToastProvider no hace nada (no rompe pruebas aisladas). */
export function useToasts(): ToastApi {
  return useContext(ToastContext);
}

/** Trazos del ícono (16x16) de cada tono: check, cruz, "i" y exclamación. */
const TONE_ICON: Record<ToastTone, string> = {
  pass: 'M3.5 8.5l3 3 6-7',
  fail: 'M4 4l8 8M12 4l-8 8',
  info: 'M8 7v5M8 4v.5',
  warn: 'M8 3.5v6M8 12v.5',
};

/** Texto del tono que aplica al borde del ícono (misma pareja que la etiqueta). */
const TONE_BORDER: Record<ToastTone, string> = {
  pass: 'border-pass',
  fail: 'border-fail',
  info: 'border-candidate',
  warn: 'border-amber',
};

export interface ToastProviderProps {
  /** Nombre accesible del botón de cerrar ("Cerrar aviso"). */
  readonly dismissLabel: string;
  readonly children: ReactNode;
}

export function ToastProvider({ dismissLabel, children }: ToastProviderProps) {
  const [items, setItems] = useState<ToastEntry[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const push = useCallback((input: ToastInput) => {
    seq.current += 1;
    const id = `toast-${seq.current}`;
    setItems((current) => [...current, { ...input, id }].slice(-MAX_VISIBLE_TOASTS));
    return id;
  }, []);

  const api = useMemo<ToastApi>(() => ({ push, dismiss }), [push, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* La región viva siempre montada: el lector anuncia cada aviso nuevo que entra. */}
      <div
        role="status"
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-40 flex flex-col items-end gap-2.5 sm:inset-x-auto sm:right-6 sm:bottom-6"
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} dismissLabel={dismissLabel} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({
  item,
  dismissLabel,
  onDismiss,
}: {
  readonly item: ToastEntry;
  readonly dismissLabel: string;
  readonly onDismiss: (id: string) => void;
}) {
  const style = tones[item.tone];
  const requested = item.durationMs ?? DEFAULT_DURATION_MS;
  // Un error con acción espera al usuario: no se cierra solo.
  const durationMs = item.tone === 'fail' && item.action ? 0 : requested;
  const [paused, setPaused] = useState(false);
  const remaining = useRef(durationMs);
  const barRef = useRef<HTMLSpanElement>(null);
  const { id } = item;

  // La duración de la barra va por CSSOM (CSP de estilos solo con nonce: sin style="" en el HTML).
  useEffect(() => {
    if (barRef.current && durationMs > 0) {
      barRef.current.style.animationDuration = `${durationMs}ms`;
    }
  }, [durationMs]);

  // Temporizador con tiempo restante: al pausar (puntero o foco) conserva lo que falta.
  useEffect(() => {
    if (durationMs <= 0 || paused) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => {
      onDismiss(id);
    }, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [durationMs, paused, id, onDismiss]);

  return (
    <div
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
      className="pointer-events-auto relative flex w-full max-w-sm animate-hm-rise motion-reduce:animate-none gap-3 overflow-hidden border border-border bg-panel-raised py-3 pl-3.5 pr-2 pb-3.5 text-sm shadow-hm-pop"
    >
      <span aria-hidden className={cn('absolute inset-y-0 left-0 w-[3px]', style.bar)} />
      <span
        aria-hidden
        className={cn(
          'mt-px flex size-[22px] shrink-0 items-center justify-center border',
          TONE_BORDER[item.tone],
          style.tag,
        )}
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="square"
          className="size-3.5"
        >
          <path d={TONE_ICON[item.tone]} />
        </svg>
      </span>
      <div className="min-w-0 flex-1">
        <span className={cn('label-mono block pb-0.5 font-medium', style.tag)}>{style.label}</span>
        <p className="font-medium">{item.title}</p>
        {item.body ? <div className="mt-1 text-text-2">{item.body}</div> : null}
        {item.action ? (
          <button
            type="button"
            onClick={() => {
              item.action?.onClick();
              onDismiss(id);
            }}
            className="label-mono mt-2 border border-border px-2 py-1 text-foreground transition-colors hover:border-amber hover:text-amber-text"
          >
            {item.action.label}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => {
          onDismiss(id);
        }}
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
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-border">
        {durationMs > 0 ? (
          <span
            ref={barRef}
            data-testid="toast-progress"
            className={cn(
              'hm-toast-bar block h-full origin-left',
              style.bar,
              paused && '[animation-play-state:paused]',
            )}
          />
        ) : null}
      </span>
    </div>
  );
}
