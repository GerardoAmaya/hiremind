import { localeSchema, orgSlugParamSchema, type Locale } from '@hiremind/shared';
import { z } from 'zod';

/**
 * Página insertable de vacantes (/careers/<slug>/embed): solo lectura, sin formularios ni sesión.
 * Es la ÚNICA ruta que otro sitio puede enmarcar (frame-ancestors * y sin X-Frame-Options); el
 * resto conserva sus cabeceras anti-framing (ver lib/security-headers.ts y proxy.ts).
 */

export const EMBED_THEMES = ['dark', 'light'] as const;
export type EmbedTheme = (typeof EMBED_THEMES)[number];
const embedThemeSchema = z.enum(EMBED_THEMES);

// Mensaje de alto automático (la página insertada lo manda a la ventana que la contiene).
import { EMBED_HEIGHT_MAX, EMBED_HEIGHT_MIN, EMBED_MESSAGE_TYPE } from './embed-protocol';

export { EMBED_HEIGHT_MAX, EMBED_HEIGHT_MIN, EMBED_MESSAGE_TYPE };

/** Ruta insertable exacta (con o sin barra final). */
const EMBED_PATH = /^\/careers\/([^/]+)\/embed\/?$/;

export function isEmbedPath(pathname: string): boolean {
  const match = EMBED_PATH.exec(pathname);
  return match?.[1] !== undefined && orgSlugParamSchema.safeParse(match[1]).success;
}

export interface EmbedOptions {
  readonly theme: EmbedTheme;
  /** Idioma forzado del contenido; null = el del navegador de quien lo ve. */
  readonly lang: Locale | null;
}

const first = (value: string | string[] | null | undefined) =>
  Array.isArray(value) ? value[0] : (value ?? undefined);

/** ?theme y ?lang en lista blanca: cualquier otro valor cae al predeterminado. */
export function parseEmbedOptions(params: {
  theme?: string | string[] | null | undefined;
  lang?: string | string[] | null | undefined;
}): EmbedOptions {
  const theme = embedThemeSchema.safeParse(first(params.theme));
  const lang = localeSchema.safeParse(first(params.lang));
  return { theme: theme.success ? theme.data : 'dark', lang: lang.success ? lang.data : null };
}

export function embedPath(slug: string, options: EmbedOptions): string {
  const params = new URLSearchParams({ theme: options.theme });
  if (options.lang !== null) params.set('lang', options.lang);
  return `/careers/${encodeURIComponent(slug)}/embed?${params.toString()}`;
}

/** Escapa texto para un atributo HTML entre comillas dobles. */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export interface EmbedSnippetInput extends EmbedOptions {
  /** Origen público de HireMind (https://...). */
  readonly origin: string;
  readonly slug: string;
  /** Título accesible del iframe ("Vacantes en Acme"). */
  readonly title: string;
  /** Incluye el script de alto automático (sin él, el iframe usa un alto fijo con scroll). */
  readonly autoHeight: boolean;
}

/**
 * Código para pegar en el sitio de la empresa. El script de alto automático valida el ORIGEN y la
 * VENTANA del mensaje y su forma antes de tocar el iframe, y acota el alto. El iframe va con
 * sandbox (solo scripts, mismo origen y popups que escapan del sandbox para abrir la vacante).
 */
export function embedSnippet(input: EmbedSnippetInput): string {
  if (!orgSlugParamSchema.safeParse(input.slug).success) throw new Error('invalid slug');
  const origin = new URL(input.origin).origin;
  const src = new URL(embedPath(input.slug, input), origin).toString();
  const id = `hiremind-careers-${input.slug}`;
  const iframe = [
    `<iframe id="${id}"`,
    `  src="${escapeAttribute(src)}"`,
    `  title="${escapeAttribute(input.title)}"`,
    '  loading="lazy"',
    '  referrerpolicy="strict-origin-when-cross-origin"',
    '  sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"',
    `  style="display:block;width:100%;height:${input.autoHeight ? '480' : '720'}px;border:0;"`,
    '></iframe>',
  ].join('\n');
  if (!input.autoHeight) return iframe;
  const script = `<script>
(function () {
  var frame = document.getElementById(${JSON.stringify(id)});
  var origin = ${JSON.stringify(origin)};
  window.addEventListener('message', function (event) {
    if (!frame || event.origin !== origin || event.source !== frame.contentWindow) return;
    var data = event.data;
    if (!data || data.type !== ${JSON.stringify(EMBED_MESSAGE_TYPE)} || typeof data.height !== 'number' || !isFinite(data.height)) return;
    frame.style.height = Math.min(Math.max(Math.round(data.height), ${String(EMBED_HEIGHT_MIN)}), ${String(EMBED_HEIGHT_MAX)}) + 'px';
  });
})();
</script>`;
  return `${iframe}\n${script}`;
}
