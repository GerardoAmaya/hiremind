import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';

export interface MissionStage<V extends string> {
  readonly value: V;
  /** Marca de tiempo de misión, p. ej. "T+00:15". */
  readonly time: string;
  readonly label: string;
  readonly detail: string;
  /** Etapa larga (11 s en vez de 6): su barra de avance dura lo mismo que su autoplay. */
  readonly long?: boolean;
}

export interface MissionTimelineProps<V extends string> {
  /** Prefijo de ids: pestaña `${idPrefix}-tab-${value}`, panel `${idPrefix}-panel-${value}`. */
  readonly idPrefix: string;
  /** Nombre accesible del grupo. */
  readonly label: string;
  readonly stages: readonly MissionStage<V>[];
  readonly value: V;
  readonly onChange: (value: V) => void;
  /**
   * Reproducción automática en curso: la etapa activa muestra una barra de avance CSS
   * (hm-stage-progress, se apaga con prefers-reduced-motion).
   */
  readonly playing?: boolean;
  /** Panel de la etapa activa (lo arma quien lo usa). */
  readonly children: ReactNode;
  readonly className?: string | undefined;
}

/**
 * Línea de tiempo de misión: un riel vertical de etapas (pestañas WAI-ARIA con foco itinerante,
 * flechas, Inicio y Fin) y el panel de la etapa activa al lado. En móvil el riel pasa arriba y
 * se desplaza en horizontal. Cada etapa lleva hora y número: el color nunca comunica solo.
 */
export function MissionTimeline<V extends string>({
  idPrefix,
  label,
  stages,
  value,
  onChange,
  playing = false,
  children,
  className,
}: MissionTimelineProps<V>) {
  const listRef = useRef<HTMLDivElement>(null);
  const activeIndex = Math.max(
    0,
    stages.findIndex((s) => s.value === value),
  );

  const focusAt = (index: number) => {
    const stage = stages[(index + stages.length) % stages.length];
    if (!stage) return;
    onChange(stage.value);
    listRef.current
      ?.querySelector<HTMLButtonElement>(`#${CSS.escape(`${idPrefix}-tab-${stage.value}`)}`)
      ?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => {
        focusAt(activeIndex + 1);
      },
      ArrowRight: () => {
        focusAt(activeIndex + 1);
      },
      ArrowUp: () => {
        focusAt(activeIndex - 1);
      },
      ArrowLeft: () => {
        focusAt(activeIndex - 1);
      },
      Home: () => {
        focusAt(0);
      },
      End: () => {
        focusAt(stages.length - 1);
      },
    };
    const action = keys[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  };

  return (
    <div
      className={cn(
        'grid border border-border bg-panel lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]',
        className,
      )}
    >
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        aria-orientation="vertical"
        onKeyDown={onKeyDown}
        className="flex overflow-x-auto border-b border-border [scrollbar-width:none] lg:flex-col lg:overflow-visible lg:border-b-0 lg:border-r"
      >
        {stages.map((stage, index) => {
          const selected = stage.value === value;
          const done = index < activeIndex;
          return (
            <button
              key={stage.value}
              type="button"
              role="tab"
              id={`${idPrefix}-tab-${stage.value}`}
              aria-selected={selected}
              aria-controls={`${idPrefix}-panel-${stage.value}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                onChange(stage.value);
              }}
              className={cn(
                'group relative flex min-w-[11rem] shrink-0 gap-3 px-4 py-4 text-left transition-colors duration-150 lg:min-w-0',
                'border-r border-border last:border-r-0 lg:border-r-0 lg:border-b lg:last:border-b-0',
                selected ? 'bg-panel-raised' : 'hover:bg-panel-raised/60',
              )}
            >
              {/* Riel: nodo y tramo hacia la siguiente etapa. */}
              <span aria-hidden className="relative hidden w-3 shrink-0 lg:block">
                <span
                  className={cn(
                    'absolute left-1/2 top-1.5 size-2.5 -translate-x-1/2 border',
                    selected
                      ? 'border-amber bg-amber'
                      : done
                        ? 'border-amber bg-transparent'
                        : 'border-text-3 bg-transparent',
                  )}
                />
                {index < stages.length - 1 ? (
                  <span
                    className={cn(
                      'absolute -bottom-4 left-1/2 top-5 w-px -translate-x-1/2',
                      done ? 'bg-amber/70' : 'bg-border',
                    )}
                  />
                ) : null}
              </span>
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span
                    className={cn(
                      'font-mono text-[0.6875rem] tabular-nums',
                      selected ? 'text-amber-text' : 'text-text-3',
                    )}
                  >
                    {String(index + 1).padStart(2, '0')} · {stage.time}
                  </span>
                </span>
                <span
                  className={cn(
                    'block font-condensed text-lg font-medium leading-tight',
                    selected ? 'text-foreground' : 'text-text-2 group-hover:text-foreground',
                  )}
                >
                  {stage.label}
                </span>
                <span className="block text-xs text-text-3">{stage.detail}</span>
              </span>
              {selected ? (
                <span
                  aria-hidden
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-amber/25 lg:inset-y-0 lg:left-0 lg:right-auto lg:h-auto lg:w-0.5"
                >
                  {playing ? (
                    <span
                      className={cn(
                        'hm-stage-progress block bg-amber',
                        stage.long && 'hm-stage-progress-long',
                      )}
                    />
                  ) : null}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${idPrefix}-panel-${value}`}
        aria-labelledby={`${idPrefix}-tab-${value}`}
        tabIndex={0}
        className="min-w-0 p-4 sm:p-6"
      >
        {children}
      </div>
    </div>
  );
}
