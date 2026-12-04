import { cn } from '../cn';

export interface CodeExcerptProps {
  /** Líneas del fragmento: se pintan como texto, nunca como HTML. */
  readonly code: string;
  /** Número de la primera línea del fragmento. */
  readonly startLine: number;
  /** Rango (inclusive) con la banda ámbar de "señalado". */
  readonly highlight?: { readonly startLine: number; readonly endLine: number } | undefined;
  /** Encabezado en mono (`src/app.ts:12-18`). */
  readonly caption?: string | undefined;
  /** Texto accesible de las líneas resaltadas ("señalada"). */
  readonly highlightLabel?: string | undefined;
  readonly className?: string | undefined;
}

/**
 * Fragmento de código estático con números de línea y la misma banda ámbar que el editor de la
 * defensa. Para vistas de solo lectura sin cargar el editor (banco de preguntas, línea de tiempo).
 */
export function CodeExcerpt({
  code,
  startLine,
  highlight,
  caption,
  highlightLabel,
  className,
}: CodeExcerptProps) {
  const lines = code.replace(/\n$/, '').split('\n');
  return (
    <figure data-theme="dark" className={cn('border border-border bg-code', className)}>
      {caption ? (
        <figcaption className="border-b border-code-foreground/10 px-3 py-1.5 font-mono text-[0.6875rem] text-code-foreground/70">
          {caption}
        </figcaption>
      ) : null}
      {/* Con scroll propio: enfocable para recorrerlo con el teclado (WCAG 2.1.1). */}
      <pre
        tabIndex={0}
        className="hm-code max-h-80 overflow-auto py-2 font-mono text-[0.75rem] leading-5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <code className="block min-w-max">
          {lines.map((text, i) => {
            const n = startLine + i;
            const on =
              highlight !== undefined && n >= highlight.startLine && n <= highlight.endLine;
            return (
              <span
                key={n}
                data-line={n}
                data-pointed={on || undefined}
                className={cn('grid grid-cols-[3.25rem_minmax(0,1fr)]', on && 'hm-code-band')}
              >
                <span className="select-none pr-3 text-right tabular-nums text-code-foreground/55">
                  {n}
                </span>
                <span className="whitespace-pre pr-4 text-code-foreground/90">
                  {text || ' '}
                  {on && highlightLabel && n === Math.max(highlight.startLine, startLine) ? (
                    <span className="sr-only"> ({highlightLabel})</span>
                  ) : null}
                </span>
              </span>
            );
          })}
        </code>
      </pre>
    </figure>
  );
}
