import { z } from 'zod';

/**
 * Color de marca de una empresa en su página de empleos (careers, fase B).
 *
 * La empresa elige un color (#rrggbb). De él se derivan cuatro tokens por tema que siempre cumplen
 * AA contra los fondos del sistema, así ningún color propio rompe el contraste:
 * - brand: relleno de botones y marcas grandes (>= 3:1 contra el fondo de la página).
 * - brandText: texto y enlaces en el acento (>= 4.5:1 contra el fondo y el panel).
 * - brandMark: reglas, subrayados y marcas finas, UI no textual (>= 3:1 contra fondo y panel).
 * - onBrand: texto sobre el relleno (>= 4.5:1).
 * - brandHover: relleno sólido del botón al pasar el cursor; se aleja de onBrand, así el texto
 *   nunca baja de 4.5:1 (un relleno con alfa, como bg-brand/90, sí lo bajaba sobre el fondo).
 *
 * Se conservan el tono y el croma (OKLCH) y solo se mueve la luminosidad L, en pasos de 0.01: más
 * clara en el tema oscuro, más oscura en el claro. Si el relleno tuviera que moverse más de 0.35 el
 * color dejaría de reconocerse: entonces no hay tokens (null) y la página usa el ámbar del sistema.
 * El texto y las marcas finas sí pueden moverse más (como el ámbar del sistema, que en claro es
 * #8a5800): su trabajo es leerse, y conservan el tono.
 *
 * Pura y sin dependencias: la API la llama al leer la empresa (no se guarda, así una mejora del
 * algoritmo cambia todas las páginas a la vez) y la web la usa en la vista previa de ajustes.
 */

/** Hex de entrada ya normalizado: siempre minúsculas. */
export const BRAND_HEX_PATTERN = /^#[0-9a-f]{6}$/;

/** Fondos del sistema por tema (tokens.css): página y panel. */
export const BRAND_BACKGROUNDS = {
  dark: { page: '#0b0c0e', panel: '#121418' },
  light: { page: '#f3f4f6', panel: '#ffffff' },
} as const;

/** Texto oscuro del sistema sobre rellenos claros (como --hm-on-amber en oscuro). */
const ON_DARK_TEXT = '#0b0c0e';
const ON_LIGHT_TEXT = '#ffffff';

export const BRAND_TEXT_CONTRAST = 4.5;
export const BRAND_UI_CONTRAST = 3;
/** Cuánto puede moverse L en el relleno antes de que el color deje de reconocerse. */
export const BRAND_MAX_SHIFT = 0.35;
const STEP = 0.01;
/** Cuánto se mueve L en el relleno al pasar el cursor (visible, sin cambiar de color). */
export const BRAND_HOVER_SHIFT = 0.05;

const brandHexSchema = z.string().regex(BRAND_HEX_PATTERN);
export const brandThemeSchema = z.object({
  brand: brandHexSchema,
  brandText: brandHexSchema,
  brandMark: brandHexSchema,
  onBrand: brandHexSchema,
  brandHover: brandHexSchema,
});
export type BrandTheme = z.infer<typeof brandThemeSchema>;
export const brandTokensSchema = z.object({ dark: brandThemeSchema, light: brandThemeSchema });
export type BrandTokens = z.infer<typeof brandTokensSchema>;

export type BrandThemeName = keyof typeof BRAND_BACKGROUNDS;

/** Detalle de la derivación (la vista previa de ajustes lo usa para avisar si se ajustó el tono). */
export interface BrandDerivation {
  readonly tokens: BrandTokens | null;
  /** Temas en los que alguno de los tokens tuvo que alejarse del color elegido. */
  readonly adjusted: readonly BrandThemeName[];
}

// ---------- Conversión de color (sRGB <-> OKLab/OKLCH) ----------

type Rgb = readonly [number, number, number];

function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function rgbToHex(rgb: Rgb): string {
  return `#${rgb
    .map((channel) =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

interface Oklch {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

function rgbToOklch(rgb: Rgb): Oklch {
  const [r, g, b] = rgb.map(toLinear) as unknown as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: Math.atan2(B, A) };
}

/** OKLCH -> sRGB lineal sin recortar (puede salir de [0, 1] si el color está fuera de gama). */
function oklchToLinear({ l: L, c, h }: Oklch): Rgb {
  const A = c * Math.cos(h);
  const B = c * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: Rgb) => rgb.every((channel) => channel >= -1e-4 && channel <= 1 + 1e-4);

/**
 * Hex de un color OKLCH. Si queda fuera de sRGB se baja el croma (búsqueda binaria) hasta que
 * entra: conserva el tono y la luminosidad, que es lo que el contraste necesita.
 */
function oklchToHex(color: Oklch): string {
  const l = Math.min(1, Math.max(0, color.l));
  let rgb = oklchToLinear({ ...color, l });
  if (!inGamut(rgb)) {
    let lo = 0;
    let hi = color.c;
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear({ l, c: mid, h: color.h }))) lo = mid;
      else hi = mid;
    }
    rgb = oklchToLinear({ l, c: lo, h: color.h });
  }
  return rgbToHex(rgb.map(toGamma) as unknown as Rgb);
}

// ---------- Contraste WCAG ----------

/** Luminancia relativa WCAG 2.x de un hex. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contraste WCAG 2.x entre dos hex (1 a 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

// ---------- Derivación ----------

interface Found {
  readonly hex: string;
  readonly shift: number;
}

/**
 * Mueve L desde el color elegido, en pasos de 0.01 hacia `direction`, hasta que el candidato cumple
 * `target` contra todos los fondos. El paso 0 es el hex original (sin redondeos de ida y vuelta).
 */
function searchL(
  source: string,
  origin: Oklch,
  direction: 1 | -1,
  passes: (hex: string) => boolean,
): Found | null {
  if (passes(source)) return { hex: source, shift: 0 };
  for (let step = 1; step <= Math.ceil(1 / STEP); step += 1) {
    const l = origin.l + direction * step * STEP;
    if (l < -STEP || l > 1 + STEP) break;
    const hex = oklchToHex({ ...origin, l });
    if (passes(hex)) return { hex, shift: Math.abs(l - origin.l) };
  }
  return null;
}

/**
 * Relleno del botón al pasar el cursor: L se aleja del texto onBrand (más oscuro bajo texto blanco,
 * más claro bajo texto oscuro), así el contraste del texto solo sube. Si el relleno ya está en el
 * extremo y no cambia, se prueba el otro sentido mientras el texto siga en 4.5:1; si tampoco, el
 * mismo relleno (nunca un tono que baje el contraste).
 */
function hoverOf(brand: string, onBrand: string): string {
  const origin = rgbToOklch(hexToRgb(brand));
  const away = onBrand === ON_LIGHT_TEXT ? -1 : 1;
  for (const direction of [away, -away]) {
    const hex = oklchToHex({ ...origin, l: origin.l + direction * BRAND_HOVER_SHIFT });
    if (hex !== brand && contrastRatio(onBrand, hex) >= BRAND_TEXT_CONTRAST) return hex;
  }
  return brand;
}

const meets = (hex: string, backgrounds: readonly string[], target: number) =>
  backgrounds.every((background) => contrastRatio(hex, background) >= target);

function deriveTheme(
  source: string,
  origin: Oklch,
  theme: BrandThemeName,
): { tokens: BrandTheme; adjusted: boolean } | null {
  const { page, panel } = BRAND_BACKGROUNDS[theme];
  const direction = theme === 'dark' ? 1 : -1;
  const both = [page, panel];
  const text = searchL(source, origin, direction, (hex) => meets(hex, both, BRAND_TEXT_CONTRAST));
  const mark = searchL(source, origin, direction, (hex) => meets(hex, both, BRAND_UI_CONTRAST));
  const fill = searchL(source, origin, direction, (hex) => meets(hex, [page], BRAND_UI_CONTRAST));
  if (text === null || mark === null || fill === null || fill.shift > BRAND_MAX_SHIFT) return null;

  // Texto sobre el relleno: el oscuro del sistema, si no blanco; si ninguno llega a 4.5, se
  // oscurece el relleno hasta que el blanco pase (sin perder el 3:1 contra la página).
  let brand = fill.hex;
  let shift = fill.shift;
  let onBrand: string;
  if (contrastRatio(ON_DARK_TEXT, brand) >= BRAND_TEXT_CONTRAST) onBrand = ON_DARK_TEXT;
  else if (contrastRatio(ON_LIGHT_TEXT, brand) >= BRAND_TEXT_CONTRAST) onBrand = ON_LIGHT_TEXT;
  else {
    const fillOrigin = rgbToOklch(hexToRgb(brand));
    const darker = searchL(
      brand,
      fillOrigin,
      -1,
      (hex) =>
        contrastRatio(ON_LIGHT_TEXT, hex) >= BRAND_TEXT_CONTRAST &&
        contrastRatio(hex, page) >= BRAND_UI_CONTRAST,
    );
    if (darker === null) return null;
    brand = darker.hex;
    shift = Math.abs(fillOrigin.l - darker.shift - origin.l);
    onBrand = ON_LIGHT_TEXT;
  }
  if (shift > BRAND_MAX_SHIFT) return null;
  return {
    tokens: {
      brand,
      brandText: text.hex,
      brandMark: mark.hex,
      onBrand,
      brandHover: hoverOf(brand, onBrand),
    },
    adjusted: brand !== source || text.hex !== source || mark.hex !== source,
  };
}

/**
 * Tokens de marca con su detalle. `hex` debe venir ya validado y en minúsculas; cualquier otra
 * cosa devuelve null (nunca se arma CSS con un valor sin comprobar).
 */
export function deriveBrand(hex: string | null | undefined): BrandDerivation {
  if (typeof hex !== 'string' || !BRAND_HEX_PATTERN.test(hex))
    return { tokens: null, adjusted: [] };
  const origin = rgbToOklch(hexToRgb(hex));
  const dark = deriveTheme(hex, origin, 'dark');
  const light = deriveTheme(hex, origin, 'light');
  if (dark === null || light === null) return { tokens: null, adjusted: [] };
  const adjusted: BrandThemeName[] = [];
  if (dark.adjusted) adjusted.push('dark');
  if (light.adjusted) adjusted.push('light');
  return { tokens: { dark: dark.tokens, light: light.tokens }, adjusted };
}

/** Solo los tokens (lo que viaja en la página pública). */
export function deriveBrandTokens(hex: string | null | undefined): BrandTokens | null {
  return deriveBrand(hex).tokens;
}
