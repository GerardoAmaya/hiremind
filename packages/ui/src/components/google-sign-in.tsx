import type { AnchorHTMLAttributes, SVGProps } from 'react';
import { cn } from '../cn';

/** "G" oficial de Google (decorativa: el texto del enlace ya dice "Google"). */
export function GoogleMark({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      className={cn('size-5 shrink-0', className)}
      {...props}
    >
      <path
        className="fill-google-red"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        className="fill-google-blue"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        className="fill-google-yellow"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        className="fill-google-green"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export interface GoogleSignInLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  /** URL de inicio del flujo en la API (navegación completa, no fetch). */
  readonly href: string;
  /** Texto visible, p. ej. "Continuar con Google". */
  readonly label: string;
}

/**
 * Entrada con Google: un enlace normal (Enter/Tab funcionan sin JS extra). La "G" va en una
 * celda propia, como un puerto del panel; el borde se enciende en ámbar al pasar o enfocar.
 */
export function GoogleSignInLink({ href, label, className, ...props }: GoogleSignInLinkProps) {
  return (
    <a
      href={href}
      className={cn(
        'group relative flex h-12 w-full items-stretch overflow-hidden rounded-sm border border-border bg-panel-raised text-foreground',
        'transition-[border-color,color,transform] duration-150 ease-hm-out hover:border-amber focus-visible:border-amber active:translate-y-px',
        className,
      )}
      {...props}
    >
      <span className="grid w-12 place-items-center border-r border-border bg-panel transition-colors duration-150 group-hover:border-amber group-focus-visible:border-amber">
        <GoogleMark />
      </span>
      <span className="flex flex-1 items-center justify-between gap-3 px-4 font-mono text-xs uppercase tracking-[0.12em] group-hover:text-amber-text">
        {label}
        <span aria-hidden className="text-text-3 group-hover:text-amber-text">
          →
        </span>
      </span>
    </a>
  );
}

/** Separador "o" entre la entrada con Google y el formulario de correo. */
export function AuthDivider({ label, className }: { label: string; className?: string }) {
  return (
    <div role="separator" aria-label={label} className={cn('flex items-center gap-3', className)}>
      <span aria-hidden className="h-px flex-1 bg-border" />
      <span aria-hidden className="label-mono text-text-3">
        {label}
      </span>
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  );
}
