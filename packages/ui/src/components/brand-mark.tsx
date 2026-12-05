import { cn } from '../cn';

const sizes = {
  sm: { box: 'size-10', text: 'text-lg', px: 40 },
  md: { box: 'size-14', text: 'text-2xl', px: 56 },
  lg: { box: 'size-20 sm:size-24', text: 'text-4xl sm:text-5xl', px: 96 },
} as const;

export interface BrandMarkProps {
  /** Nombre de la empresa (texto alternativo del logo y letra del monograma). */
  readonly name: string;
  /** URL same-origin del logo ya validado; sin logo se dibuja el monograma. */
  readonly src?: string | null | undefined;
  readonly size?: keyof typeof sizes;
  /** El logo acompaña al nombre visible: entonces es decorativo (alt vacío). */
  readonly decorative?: boolean;
  readonly className?: string | undefined;
}

/**
 * Marca de una empresa: su logo sobre una placa clara (los logos suelen ser oscuros) dentro de las
 * esquinas abiertas del sistema, o un monograma si no hay logo. El logo nunca cambia los colores
 * del sistema de diseño: solo ocupa su placa.
 */
export function BrandMark({
  name,
  src,
  size = 'md',
  decorative = false,
  className,
}: BrandMarkProps) {
  const s = sizes[size];
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? '·';
  return (
    <span
      className={cn(
        'hm-category-mark relative inline-flex shrink-0 items-center justify-center p-1.5',
        s.box,
        className,
      )}
    >
      {src ? (
        <span className="flex size-full items-center justify-center bg-logo-plate p-1">
          <img
            src={src}
            alt={decorative ? '' : name}
            width={s.px}
            height={s.px}
            // El grande va en el héroe (arriba del pliegue): carga inmediata; el resto, diferida.
            loading={size === 'lg' ? 'eager' : 'lazy'}
            decoding="async"
            className="max-h-full max-w-full object-contain"
          />
        </span>
      ) : (
        <span
          aria-hidden={decorative ? true : undefined}
          role={decorative ? undefined : 'img'}
          aria-label={decorative ? undefined : name}
          className={cn('font-condensed font-semibold leading-none text-amber-text', s.text)}
        >
          {initial}
        </span>
      )}
    </span>
  );
}
