import { cn } from '../cn';

const sizes = {
  sm: { box: 'size-10', text: 'text-base tracking-tight', px: 40 },
  md: { box: 'size-14', text: 'text-xl tracking-tight', px: 56 },
  lg: { box: 'size-20 sm:size-24', text: 'text-3xl tracking-[-0.04em] sm:text-4xl', px: 96 },
} as const;

export interface BrandMarkProps {
  /** Nombre de la empresa (texto alternativo del logo y letras del monograma). */
  readonly name: string;
  /** URL same-origin del logo ya validado; sin logo se dibuja el monograma. */
  readonly src?: string | null | undefined;
  readonly size?: keyof typeof sizes;
  /** El logo acompaña al nombre visible: entonces es decorativo (alt vacío). */
  readonly decorative?: boolean;
  /** Carga inmediata del logo (arriba del pliegue: masthead o héroe). Por defecto, solo `lg`. */
  readonly priority?: boolean | undefined;
  /**
   * Color del monograma: 'system' (ámbar de HireMind) o 'brand' (el acento de la empresa en
   * careers, dentro de [data-careers-brand]).
   */
  readonly tone?: 'system' | 'brand' | undefined;
  readonly className?: string | undefined;
}

/**
 * Iniciales del monograma: la primera letra de las dos primeras palabras ("TechTeam Solutions" →
 * "TS"); con una sola palabra, sus dos primeras letras ("Acme" → "AC"). Array.from recorre por
 * puntos de código: un emoji o una letra fuera del plano básico no se parte a la mitad.
 */
export function monogramOf(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => Array.from(word.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+/u, '')))
    .filter((chars) => chars.length > 0);
  const [first, second] = words;
  if (first === undefined) return '·';
  const letters = second !== undefined ? [first[0], second[0]] : first.slice(0, 2);
  return letters.join('').toLocaleUpperCase();
}

/**
 * Marca de una empresa: su logo sobre una placa clara (los logos suelen ser oscuros) dentro de las
 * esquinas abiertas del sistema, o un monograma de dos iniciales si no hay logo.
 *
 * Color (decisión de la fase B, aprobada; reemplaza la regla anterior "el logo nunca cambia los
 * colores del sistema"): en careers la empresa puede fijar su color de marca y ese color pasa a ser
 * el acento de su página. El monograma lo toma con `tone="brand"`: sin color propio es el ámbar del
 * sistema; con color propio, el tono de texto que deriva deriveBrandTokens con contraste AA
 * garantizado en cada tema. Fuera de careers (`tone="system"`, la consola) sigue siendo ámbar. El
 * logo en sí nunca se recolorea ni se analiza para cambiar colores: solo ocupa su placa.
 */
export function BrandMark({
  name,
  src,
  size = 'md',
  decorative = false,
  priority,
  tone = 'system',
  className,
}: BrandMarkProps) {
  const s = sizes[size];
  const eager = priority ?? size === 'lg';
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
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="max-h-full max-w-full object-contain"
          />
        </span>
      ) : (
        <span
          aria-hidden={decorative ? true : undefined}
          role={decorative ? undefined : 'img'}
          aria-label={decorative ? undefined : name}
          className={cn(
            'font-condensed font-semibold leading-none',
            tone === 'brand' ? 'text-brand-text' : 'text-amber-text',
            s.text,
          )}
        >
          {monogramOf(name)}
        </span>
      )}
    </span>
  );
}
