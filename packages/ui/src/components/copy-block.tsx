import { useEffect, useState } from 'react';
import { cn } from '../cn';

export interface CopyBlockProps {
  /** Título de la barra (p. ej. el nombre del archivo). */
  readonly title: string;
  /** Nombre accesible del bloque de código. */
  readonly label: string;
  readonly code: string;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly failedLabel: string;
  readonly className?: string | undefined;
}

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Bloque de código copiable (oscuro en ambos temas, como la terminal): barra con título y botón
 * "Copiar". El resultado se anuncia en una región viva y el botón muestra ✓ durante unos segundos.
 * El área de código es enfocable para recorrerla con el teclado.
 */
export function CopyBlock({
  title,
  label,
  code,
  copyLabel,
  copiedLabel,
  failedLabel,
  className,
}: CopyBlockProps) {
  const [state, setState] = useState<CopyState>('idle');

  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => {
      setState('idle');
    }, 2500);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);

  const copy = async () => {
    try {
      // Sin portapapeles (contexto no seguro o navegador viejo) esto lanza y se anuncia el fallo.
      await navigator.clipboard.writeText(code);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <div
      data-theme="dark"
      className={cn('border border-border bg-code text-code-foreground', className)}
    >
      <div className="flex items-center justify-between gap-3 border-b border-code-foreground/15 py-1.5 pl-4 pr-1.5">
        <span className="flex min-w-0 items-center gap-2 font-mono text-[0.6875rem] uppercase tracking-[0.12em] text-code-foreground/70">
          <span aria-hidden className="text-amber-text">
            ▍
          </span>
          <span className="truncate normal-case tracking-normal">{title}</span>
        </span>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex h-7 items-center gap-1.5 border border-code-foreground/20 px-2 font-mono text-[0.6875rem] uppercase tracking-[0.12em] text-code-foreground/80 transition-colors hover:border-amber hover:text-amber-text"
        >
          <span aria-hidden className={state === 'copied' ? 'text-pass' : 'text-amber-text'}>
            {state === 'copied' ? '✓' : state === 'failed' ? '!' : '⧉'}
          </span>
          {copyLabel}
        </button>
      </div>
      <pre
        tabIndex={0}
        aria-label={label}
        className="overflow-x-auto px-4 py-3 font-mono text-[0.75rem] leading-6 focus-visible:outline-offset-[-2px]"
      >
        <code>{code}</code>
      </pre>
      <p role="status" aria-live="polite" className="sr-only">
        {state === 'copied' ? copiedLabel : state === 'failed' ? failedLabel : ''}
      </p>
    </div>
  );
}
