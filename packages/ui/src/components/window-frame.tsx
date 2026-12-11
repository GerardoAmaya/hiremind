import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export interface WindowFrameProps extends HTMLAttributes<HTMLElement> {
  /** Texto de la barra de título, p. ej. "hiremind · informe". */
  readonly title: string;
}

/**
 * Ventana para mostrar una captura de la app: barra de título con tres marcas cuadradas (el
 * sistema no usa círculos de semáforo) y el contenido debajo. Lleva el resplandor ámbar de los
 * aparatos de muestra, más tenue (shadow-hm-window). Es un <figure>: el texto alternativo va en la imagen.
 */
export function WindowFrame({ title, className, children, ...props }: WindowFrameProps) {
  return (
    <figure
      className={cn('overflow-hidden border border-border bg-panel shadow-hm-window', className)}
      {...props}
    >
      <div className="flex items-center gap-3 border-b border-border bg-inset px-3.5 py-2">
        <span aria-hidden className="flex gap-1.5">
          <span className="size-2 bg-amber" />
          <span className="size-2 bg-control" />
          <span className="size-2 bg-control" />
        </span>
        <span className="truncate font-mono text-xs text-text-3">{title}</span>
      </div>
      {children}
    </figure>
  );
}
