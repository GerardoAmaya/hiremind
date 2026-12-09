import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export type PhoneFrameProps = HTMLAttributes<HTMLDivElement>;

/**
 * Marco de teléfono para mostrar una captura de la app en móvil (proporción 390 × 844). Solo es
 * el bisel y la bocina: el contenido (una imagen que lo llena) va como hijo. Decorativo: quien lo
 * usa pone el texto alternativo en la imagen.
 */
export function PhoneFrame({ className, children, ...props }: PhoneFrameProps) {
  return (
    <div
      className={cn(
        'relative aspect-[390/844] overflow-hidden rounded-[2rem] border-[6px] border-inset bg-code shadow-hm-pop outline outline-1 outline-control',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className="absolute left-1/2 top-1.5 z-10 h-1 w-12 -translate-x-1/2 rounded-full bg-inset"
      />
      {children}
    </div>
  );
}
