import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '../cn';

export type TerminalEntryKind = 'command' | 'ok' | 'fail' | 'wait' | 'info' | 'output';

export interface TerminalEntry {
  /** Estable entre renders: así solo las líneas nuevas se anuncian y se animan. */
  readonly id: string;
  readonly kind: TerminalEntryKind;
  readonly text: string;
  /** Dato corto a la derecha (contadores, duración). */
  readonly meta?: string | undefined;
}

export interface TerminalBlockProps {
  /** Título de la barra superior (p. ej. "runner // validación"). */
  readonly title: string;
  /** Nombre accesible del registro. */
  readonly label: string;
  readonly entries: readonly TerminalEntry[];
  /** En vivo: cursor parpadeante al final y testigo en la barra. */
  readonly live?: boolean | undefined;
  /** Texto del testigo en vivo ("EN VIVO"). */
  readonly liveLabel?: string | undefined;
  /** Contenido a la derecha de la barra (intento, reloj...). */
  readonly status?: ReactNode;
  readonly className?: string | undefined;
}

const prefix: Record<Exclude<TerminalEntryKind, 'command' | 'output'>, [string, string]> = {
  ok: [' OK ', 'text-pass'],
  fail: ['FAIL', 'text-fail'],
  wait: ['WAIT', 'text-amber-text'],
  info: ['INFO', 'text-candidate'],
};

/**
 * Terminal oscura en ambos temas para procesos largos (generación y validación de retos).
 * A diferencia de TerminalLog, respeta saltos de línea (salida cruda de un runner), hace scroll
 * propio y se pega al final mientras el usuario no suba a leer. El área de scroll es enfocable
 * para poder recorrerla con el teclado.
 */
export function TerminalBlock({
  title,
  label,
  entries,
  live = false,
  liveLabel,
  status,
  className,
}: TerminalBlockProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [entries]);

  return (
    <div
      data-theme="dark"
      className={cn('border border-border bg-code text-code-foreground', className)}
    >
      <div className="flex items-center justify-between gap-3 border-b border-code-foreground/15 px-4 py-2">
        <span className="flex min-w-0 items-center gap-2 font-mono text-[0.6875rem] uppercase tracking-[0.12em] text-code-foreground/70">
          <span aria-hidden className="text-amber-text">
            ▍
          </span>
          <span className="truncate">{title}</span>
        </span>
        <span className="flex shrink-0 items-center gap-3 font-mono text-[0.6875rem] uppercase tracking-[0.12em]">
          {status}
          {live && liveLabel ? (
            <span className="flex items-center gap-1.5 text-amber-text">
              <span aria-hidden className="relative inline-flex size-1.5">
                <span className="absolute inset-0 animate-hm-ping bg-amber" />
                <span className="relative size-1.5 bg-amber" />
              </span>
              {liveLabel}
            </span>
          ) : null}
        </span>
      </div>
      <div
        ref={scrollRef}
        role="log"
        aria-label={label}
        tabIndex={0}
        onScroll={(event) => {
          const el = event.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="max-h-96 overflow-y-auto px-4 py-3 font-mono text-[0.75rem] leading-6 focus-visible:outline-offset-[-2px]"
      >
        <ol className="space-y-0.5">
          {entries.map((entry) => (
            <li key={entry.id} className="animate-hm-rise">
              <Line entry={entry} />
            </li>
          ))}
          {live ? (
            <li aria-hidden className="flex items-center gap-2 pt-1 text-amber-text">
              <span>$</span>
              <span className="inline-block h-4 w-2 animate-hm-blink bg-amber" />
            </li>
          ) : null}
        </ol>
      </div>
    </div>
  );
}

function Line({ entry }: { entry: TerminalEntry }) {
  if (entry.kind === 'command') {
    return (
      <p className="flex gap-2 text-code-foreground">
        <span aria-hidden className="text-amber-text">
          $
        </span>
        <span className="min-w-0 break-words">{entry.text}</span>
      </p>
    );
  }
  if (entry.kind === 'output') {
    return (
      <pre className="whitespace-pre-wrap break-words border-l border-code-foreground/20 pl-3 font-mono text-code-foreground/65">
        {entry.text}
      </pre>
    );
  }
  const [text, tone] = prefix[entry.kind];
  return (
    <p className="flex gap-3">
      <span className={cn('shrink-0 whitespace-pre', tone)}>[{text}]</span>
      <span className="min-w-0 flex-1 break-words text-code-foreground/90">{entry.text}</span>
      {entry.meta ? (
        <span className="shrink-0 tabular-nums text-code-foreground/60">{entry.meta}</span>
      ) : null}
    </p>
  );
}
