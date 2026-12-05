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
  /** 'sheet': panel pegado al borde inferior (filtros en móvil). Por defecto, centrado arriba. */
  readonly placement?: 'center' | 'sheet' | undefined;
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
  placement = 'center',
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

  // Con el diálogo abierto la página de fondo no se desplaza (en iOS se movía bajo el velo). Clase
  // en <html> definida en base.css: sin estilos inline (CSP).
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.classList.add('hm-scroll-lock');
    return () => {
      root.classList.remove('hm-scroll-lock');
    };
  }, [open]);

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
    <div
      className={cn(
        'fixed inset-0 z-50 flex justify-center',
        placement === 'sheet' ? 'items-end' : 'items-start px-4 pt-[12vh]',
      )}
    >
      {/* Fondo: clic fuera cierra. No es enfocable: el teclado usa Esc. */}
      <div aria-hidden className="absolute inset-0 bg-scrim" onClick={onClose} />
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
          'relative w-full border border-border bg-panel shadow-hm-pop',
          placement === 'sheet'
            ? 'hm-sheet-in max-h-[88dvh] overflow-y-auto border-x-0 border-b-0'
            : 'max-w-lg animate-hm-rise',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
