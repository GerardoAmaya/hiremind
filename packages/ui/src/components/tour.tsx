import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../cn';
import { Button } from './button';
import { Kbd } from './kbd';
import { trapTab } from './focus';
import { usePrefersReducedMotion } from './use-reduced-motion';

export interface TourStep {
  readonly id: string;
  /** Selector CSS del elemento a resaltar. Sin selector, el paso va centrado y sin foco de luz. */
  readonly target?: string | null | undefined;
  readonly title: string;
  readonly body: ReactNode;
}

export interface TourLabels {
  readonly next: string;
  readonly back: string;
  readonly skip: string;
  readonly done: string;
  /** "Paso 2 de 5". */
  readonly progress: (current: number, total: number) => string;
  /** Ayuda de teclado corta ("flechas para moverte, Esc para cerrar"). */
  readonly keyboardHint: string;
}

export interface TourProps {
  readonly open: boolean;
  readonly steps: readonly TourStep[];
  /** Paso actual (controlado). */
  readonly index: number;
  readonly onIndexChange: (index: number) => void;
  /** Se completó el último paso. */
  readonly onFinish: () => void;
  /** Se cerró antes de terminar (Saltar o Esc). */
  readonly onSkip: () => void;
  readonly labels: TourLabels;
  /**
   * Cuánto esperar a que aparezca el objetivo del paso antes de saltarlo (ms). Más alto tras una
   * navegación, cuando la sección todavía está cargando.
   */
  readonly targetTimeoutMs?: number | undefined;
}

type Placement = 'below' | 'above' | 'center' | 'sheet';

const POLL_MS = 100;
const GAP = 12;
const POPOVER_WIDTH = 352;
const SMALL_SCREEN = '(max-width: 639px)';

/** Visible = está en el documento y ocupa espacio (no display:none ni dentro de un nodo oculto). */
function findVisible(selector: string): HTMLElement | null {
  let elements: HTMLElement[];
  try {
    elements = Array.from(document.querySelectorAll<HTMLElement>(selector));
  } catch {
    return null;
  }
  // El primero que se vea: p. ej. la navegación existe dos veces (riel de escritorio y barra móvil).
  return (
    elements.find((el) => !el.closest('[inert],[hidden]') && el.getClientRects().length > 0) ?? null
  );
}

function isSmallScreen(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(SMALL_SCREEN).matches;
}

/**
 * Recorrido guiado con foco de luz sobre el elemento del paso y una tarjeta con contador,
 * Atrás / Siguiente / Saltar.
 *
 * - Teclado: flechas para moverse, Esc cierra, Tab queda dentro de la tarjeta y al cerrar el foco
 *   vuelve a donde estaba. Cada paso se anuncia en una región viva.
 * - Si el objetivo de un paso no está en pantalla (rol sin permiso, sección vacía), el paso se salta
 *   en la dirección en que se iba.
 * - En pantallas chicas la tarjeta pasa a una hoja inferior que no tapa la página.
 * - La posición se fija con CSSOM desde un efecto (no hay estilos inline en el HTML: CSP estricta).
 */
export function Tour({
  open,
  steps,
  index,
  onIndexChange,
  onFinish,
  onSkip,
  labels,
  targetTimeoutMs = 600,
}: TourProps) {
  const reduce = usePrefersReducedMotion();
  const titleId = useId();
  const bodyId = useId();
  const popoverRef = useRef<HTMLDivElement>(null);
  const spotRef = useRef<HTMLDivElement>(null);
  const direction = useRef<1 | -1>(1);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [resolved, setResolved] = useState<{ index: number; target: HTMLElement | null } | null>(
    null,
  );
  const [placement, setPlacement] = useState<Placement>('center');

  const step = steps[index];
  const ready = open && resolved !== null && resolved.index === index;
  const target = ready ? resolved.target : null;

  // Guardar el foco al abrir y devolverlo al cerrar.
  useEffect(() => {
    if (!open) return;
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const previous = returnFocus.current;
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  // Resolver el objetivo del paso; si no aparece a tiempo, saltar en la dirección actual.
  useEffect(() => {
    if (!open || !step) return;
    if (!step.target) {
      setResolved({ index, target: null });
      return;
    }
    const selector = step.target;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      const element = findVisible(selector);
      if (element) {
        setResolved({ index, target: element });
        return;
      }
      if (Date.now() - started >= targetTimeoutMs) {
        const next = index + direction.current;
        if (next >= steps.length) {
          onFinish();
        } else if (next < 0) {
          direction.current = 1;
          onIndexChange(index + 1);
        } else {
          onIndexChange(next);
        }
        return;
      }
      timer = setTimeout(attempt, POLL_MS);
    };
    attempt();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [open, step, index, steps.length, targetTimeoutMs, onFinish, onIndexChange]);

  // Llevar el objetivo a la vista.
  useEffect(() => {
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [target, reduce]);

  // Posicionar foco de luz y tarjeta; se recalcula con scroll y cambios de tamaño.
  const position = useCallback(() => {
    const popover = popoverRef.current;
    const spot = spotRef.current;
    if (!popover) return;
    if (isSmallScreen()) {
      setPlacement('sheet');
    } else if (!target) {
      setPlacement('center');
    }
    if (spot) {
      if (target) {
        const rect = target.getBoundingClientRect();
        const pad = 6;
        spot.style.setProperty('top', `${rect.top - pad}px`);
        spot.style.setProperty('left', `${rect.left - pad}px`);
        spot.style.setProperty('width', `${rect.width + pad * 2}px`);
        spot.style.setProperty('height', `${rect.height + pad * 2}px`);
      }
    }
    if (!target || isSmallScreen()) {
      for (const prop of ['top', 'left']) popover.style.removeProperty(prop);
      return;
    }
    const rect = target.getBoundingClientRect();
    const height = popover.offsetHeight;
    const width = Math.min(POPOVER_WIDTH, window.innerWidth - GAP * 2);
    const below = rect.bottom + GAP + height <= window.innerHeight;
    const above = rect.top - GAP - height >= 0;
    const top = below
      ? rect.bottom + GAP
      : above
        ? rect.top - GAP - height
        : Math.max(GAP, window.innerHeight - height - GAP);
    const left = Math.min(Math.max(GAP, rect.left), window.innerWidth - width - GAP);
    setPlacement(below || !above ? 'below' : 'above');
    popover.style.setProperty('top', `${top}px`);
    popover.style.setProperty('left', `${left}px`);
  }, [target]);

  useLayoutEffect(() => {
    if (!ready) return;
    position();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [ready, position]);

  // Foco al botón principal en cada paso.
  useEffect(() => {
    if (!ready) return;
    popoverRef.current?.querySelector<HTMLElement>('[data-tour-primary]')?.focus();
  }, [ready, index]);

  const goNext = useCallback(() => {
    direction.current = 1;
    if (index >= steps.length - 1) onFinish();
    else onIndexChange(index + 1);
  }, [index, steps.length, onFinish, onIndexChange]);

  const goBack = useCallback(() => {
    if (index === 0) return;
    direction.current = -1;
    onIndexChange(index - 1);
  }, [index, onIndexChange]);

  // Esc cierra aunque el foco se haya ido a la página (la tarjeta no bloquea los clics).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onSkip();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onSkip]);

  if (!open || !step || typeof document === 'undefined') return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      goNext();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goBack();
    } else if (popoverRef.current) {
      trapTab(event, popoverRef.current);
    }
  };

  const last = index === steps.length - 1;
  const progress = labels.progress(index + 1, steps.length);

  return createPortal(
    <div className="hm-tour" data-reduced-motion={reduce || undefined}>
      {target ? (
        // En la hoja inferior solo se marca el contorno: la página sigue legible y usable.
        <div
          ref={spotRef}
          aria-hidden
          className={cn('hm-tour-spot', placement === 'sheet' && 'hm-tour-spot-bare')}
        />
      ) : placement !== 'sheet' ? (
        <div aria-hidden className="hm-tour-dim" />
      ) : null}
      <p aria-live="polite" className="sr-only">
        {ready ? `${progress}: ${step.title}` : ''}
      </p>
      <div
        ref={popoverRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        data-placement={placement}
        className={cn(
          'hm-tour-card fixed z-70 border border-border bg-panel-raised shadow-hm-pop',
          !ready && 'invisible',
          placement === 'sheet'
            ? 'inset-x-0 bottom-0 max-h-[45vh] overflow-y-auto border-x-0 border-b-0 border-t-2 border-t-amber'
            : 'w-[min(22rem,calc(100vw-1.5rem))] border-t-2 border-t-amber',
          placement === 'center' && 'left-1/2 top-1/3 -translate-x-1/2',
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
          <span className="label-mono text-amber-text">{progress}</span>
          <span aria-hidden className="flex gap-0.5">
            {steps.map((s, i) => (
              <span key={s.id} className={cn('h-1 w-3', i <= index ? 'bg-amber' : 'bg-border')} />
            ))}
          </span>
        </div>
        <div className="space-y-2 px-4 py-3">
          <h2 id={titleId} className="font-condensed text-xl font-semibold leading-tight">
            {step.title}
          </h2>
          <div id={bodyId} className="text-sm text-text-2">
            {step.body}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
          <Button variant="ghost" size="sm" onClick={onSkip}>
            {labels.skip}
          </Button>
          <div className="flex gap-2">
            {index > 0 ? (
              <Button variant="outline" size="sm" onClick={goBack}>
                {labels.back}
              </Button>
            ) : null}
            <Button size="sm" onClick={goNext} data-tour-primary="">
              {last ? labels.done : labels.next}
            </Button>
          </div>
        </div>
        <p className="hidden items-center gap-1.5 px-4 pb-3 font-mono text-[0.6875rem] text-text-3 sm:flex">
          <Kbd>←</Kbd>
          <Kbd>→</Kbd>
          <Kbd>Esc</Kbd>
          <span>{labels.keyboardHint}</span>
        </p>
      </div>
    </div>,
    document.body,
  );
}
