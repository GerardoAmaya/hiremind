import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../cn';

export const buttonVariants = cva(
  'relative inline-flex items-center justify-center gap-2 overflow-hidden whitespace-nowrap rounded-sm font-mono text-xs uppercase tracking-[0.12em] transition-[background-color,color,border-color,transform] duration-150 ease-hm-out active:translate-y-px disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
        // Acento de la empresa (solo careers, dentro de [data-careers-brand]); sin marca, ámbar. El
        // hover es un relleno sólido derivado (brandHover), no alfa: el texto no baja de AA.
        brand: 'bg-brand text-on-brand hover:bg-brand-hover',
        outline:
          'border border-border bg-transparent text-foreground hover:border-amber hover:text-amber-text',
        ghost: 'text-text-2 hover:bg-panel-raised hover:text-foreground',
        danger: 'border border-fail/60 text-fail hover:bg-fail/10',
      },
      size: {
        sm: 'h-8 px-3',
        md: 'h-10 px-4',
        lg: 'h-12 px-6 text-sm',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  /** Estado de envío: deshabilita, marca aria-busy y muestra un indicador giratorio y una barra de barrido. */
  readonly loading?: boolean;
  /**
   * Mientras carga, el botón sigue enfocable (aria-disabled e ignora clics) en vez de usar
   * `disabled`, que en los navegadores manda el foco al <body>. Para botones que conservan el foco
   * tras la acción (p. ej. "Cargar más" que pasa a "Reintentar").
   */
  readonly keepFocusWhileLoading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  type = 'button',
  loading = false,
  keepFocusWhileLoading = false,
  disabled,
  children,
  onClick,
  ...props
}: ButtonProps) {
  const softDisabled = loading && keepFocusWhileLoading;
  return (
    <button
      type={type}
      className={cn(
        buttonVariants({ variant, size }),
        loading && 'disabled:opacity-80',
        softDisabled && 'cursor-progress opacity-80',
        className,
      )}
      disabled={disabled || (loading && !keepFocusWhileLoading)}
      aria-disabled={softDisabled || undefined}
      aria-busy={loading || undefined}
      onClick={
        softDisabled
          ? (event) => {
              event.preventDefault();
            }
          : onClick
      }
      {...props}
    >
      {loading ? (
        <span
          aria-hidden
          data-testid="button-spinner"
          className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
        />
      ) : null}
      {children}
      {loading ? (
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
          <span className="block h-full w-1/3 animate-hm-scan bg-current" />
        </span>
      ) : null}
    </button>
  );
}
