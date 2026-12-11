import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export type PhoneFrameProps = HTMLAttributes<HTMLDivElement>;

/**
 * Teléfono para mostrar una captura de la app en móvil (pantalla 390 × 844). Dibuja el cuerpo, el
 * bisel, los botones laterales y el resplandor ámbar de abajo; el contenido (una imagen que llena
 * la pantalla) va como hijo. El ancho lo decide quien lo usa con `className`. La pantalla es una
 * isla oscura (data-theme='dark'): el aparato se ve igual en ambos temas, como el editor.
 * Decorativo: el texto alternativo va en la imagen.
 */
export function PhoneFrame({ className, children, ...props }: PhoneFrameProps) {
  return (
    <div className={cn('relative', className)} {...props}>
      {/* Botones: silencio y volumen a la izquierda, encendido a la derecha. */}
      <span
        aria-hidden
        className="absolute -left-[3px] top-[18%] h-[7%] w-[3px] rounded-l-sm bg-control"
      />
      <span
        aria-hidden
        className="absolute -left-[3px] top-[28%] h-[11%] w-[3px] rounded-l-sm bg-control"
      />
      <span
        aria-hidden
        className="absolute -right-[3px] top-[24%] h-[14%] w-[3px] rounded-r-sm bg-control"
      />
      <div className="rounded-[2.4rem] bg-code p-[7px] shadow-hm-device ring-1 ring-control">
        <div
          data-theme="dark"
          className="relative aspect-[390/844] overflow-hidden rounded-[1.95rem] bg-background"
        >
          {children}
        </div>
      </div>
    </div>
  );
}
