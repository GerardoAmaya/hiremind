import type { ReactNode } from 'react';
import { cn } from '../cn';

export type CheckStatus = 'pending' | 'running' | 'ok' | 'warn' | 'fail';

const glyphs: Record<CheckStatus, { glyph: string; tone: string }> = {
  pending: { glyph: '□', tone: 'text-text-3' },
  running: { glyph: '■', tone: 'text-amber-text animate-hm-blink' },
  ok: { glyph: '✓', tone: 'text-pass' },
  warn: { glyph: '!', tone: 'text-amber-text' },
  fail: { glyph: '✗', tone: 'text-fail' },
};

export interface CheckRowProps {
  readonly status: CheckStatus;
  /** Texto del estado para lectores de pantalla ("Listo", "Falta permiso"...). */
  readonly statusLabel: string;
  readonly title: string;
  readonly children?: ReactNode;
  /** Acción a la derecha (botón de reintento, prueba de sonido...). */
  readonly action?: ReactNode;
  readonly className?: string;
}

/** Fila de verificación (pre-check de la sala): glifo de estado, título, detalle y acción. */
export function CheckRow({
  status,
  statusLabel,
  title,
  children,
  action,
  className,
}: CheckRowProps) {
  const style = glyphs[status];
  return (
    <div
      className={cn(
        'grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-4 sm:grid-cols-[1.25rem_minmax(0,1fr)_auto]',
        className,
      )}
    >
      <span aria-hidden className={cn('pt-0.5 font-mono text-sm', style.tone)}>
        {style.glyph}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="font-medium">
          {title}
          <span className="sr-only">: {statusLabel}</span>
        </p>
        {children ? <div className="text-sm text-text-2">{children}</div> : null}
      </div>
      {action ? <div className="col-start-2 sm:col-start-3 sm:self-center">{action}</div> : null}
    </div>
  );
}
