import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';
import { focusableWithin, trapTab } from './focus';

export interface ModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** id del título visible; si no hay, usa `label`. */
  readonly labelledBy?: string | undefined;
  readonly label?: string | undefined;
  readonly describedBy?: string | undefined;
  /** Selector del elemento que recibe el foco al abrir; por defecto el primero enfocable. */
  readonly initialFocus?: string | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

/**
 * Diálogo modal accesible: role=dialog + aria-modal, foco atrapado (Tab y Shift+Tab ciclan dentro),
 * Esc cierra y, al cerrar, el foco vuelve al elemento que lo abrió. Sin estilos inline (CSP).
 */
export function Modal({
  open,
  onClose,
  labelledBy,
  label,
  describedBy,
  initialFocus,
  className,
  children,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel) {
      const target = initialFocus
        ? panel.querySelector<HTMLElement>(initialFocus)
        : (focusableWithin(panel)[0] ?? panel);
      target?.focus();
    }
    return () => {
      // Devolver el foco a quien abrió el diálogo (si sigue en el documento).
      if (previous?.isConnected) previous.focus();
    };
  }, [open, initialFocus]);

  if (!open) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      onClose();
      return;
    }
    if (panelRef.current) trapTab(event, panelRef.current);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
      {/* Fondo: clic fuera cierra. No es enfocable: el teclado usa Esc. */}
      <div aria-hidden className="absolute inset-0 bg-background/85" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : label}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cn(
          'relative w-full max-w-lg animate-hm-rise border border-border bg-panel shadow-hm-pop',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
