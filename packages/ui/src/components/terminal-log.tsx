import { cn } from '../cn';

export type TerminalStatus = 'ok' | 'wait' | 'fail' | 'info';

export interface TerminalLine {
  readonly id: string;
  /** Subsistema corto (auth, rls, tls...). */
  readonly tag: string;
  readonly text: string;
  readonly status?: TerminalStatus;
}

export interface TerminalLogProps {
  readonly lines: readonly TerminalLine[];
  /** Última línea con cursor parpadeante (p. ej. "esperando credenciales"). */
  readonly prompt?: string;
  /** Nombre accesible del registro. */
  readonly label: string;
  /** Si es false, aparece completo sin efecto de "impresión". */
  readonly animated?: boolean;
  readonly className?: string;
}

const statusStyle: Record<TerminalStatus, { text: string; className: string }> = {
  ok: { text: ' OK ', className: 'text-pass' },
  wait: { text: 'WAIT', className: 'text-amber-text' },
  fail: { text: 'FAIL', className: 'text-fail' },
  info: { text: 'INFO', className: 'text-candidate' },
};

/**
 * Registro de terminal que se "imprime" línea a línea. Oscuro en ambos temas.
 * La animación es CSS pura (clase hm-type-in + retrasos por nth-child en base.css):
 * sin estilos inline, así funciona con la CSP estricta y se renderiza en servidor.
 * Con prefers-reduced-motion aparece completo.
 */
export function TerminalLog({
  lines,
  prompt,
  label,
  animated = true,
  className,
}: TerminalLogProps) {
  return (
    <div
      role="log"
      aria-label={label}
      data-theme="dark"
      className={cn(
        'overflow-hidden bg-code font-mono text-[0.75rem] leading-6 text-code-foreground',
        className,
      )}
    >
      <ol className={cn('space-y-0.5', animated && 'hm-type-in')}>
        {lines.map((line) => {
          const status = statusStyle[line.status ?? 'ok'];
          return (
            <li key={line.id} className="flex gap-3 whitespace-nowrap">
              <span className={cn('shrink-0', status.className)}>[{status.text}]</span>
              <span className="w-12 shrink-0 text-code-foreground/60">{line.tag}</span>
              <span className="truncate text-code-foreground/90">{line.text}</span>
            </li>
          );
        })}
        {prompt ? (
          <li className="mt-2 flex items-center gap-2 text-amber-text">
            <span aria-hidden>$</span>
            <span>{prompt}</span>
            <span aria-hidden className="inline-block h-4 w-2 animate-hm-blink bg-amber" />
          </li>
        ) : null}
      </ol>
    </div>
  );
}
