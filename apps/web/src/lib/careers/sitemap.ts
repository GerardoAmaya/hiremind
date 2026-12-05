import type { CareersSitemapPage } from '@hiremind/shared';
import { careersPath } from '@/lib/api/careers';

/**
 * Sitemap en dos niveles: /sitemap.xml es un índice que apunta a las páginas fijas y a una hoja
 * por cada página del sitemap de careers de la API (cada hoja muy por debajo de 50 000 URLs).
 * Funciones puras: el XML se arma escapando cada valor.
 */

export interface SitemapEntry {
  readonly url: string;
  readonly lastModified?: string | undefined;
  readonly changeFrequency?: 'daily' | 'weekly' | 'monthly' | 'yearly';
  readonly priority?: number;
}

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

export function xmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>';

export function buildUrlset(entries: readonly SitemapEntry[]): string {
  const urls = entries.map((entry) => {
    const parts = [`<loc>${xmlEscape(entry.url)}</loc>`];
    if (entry.lastModified) parts.push(`<lastmod>${xmlEscape(entry.lastModified)}</lastmod>`);
    if (entry.changeFrequency) parts.push(`<changefreq>${entry.changeFrequency}</changefreq>`);
    if (entry.priority !== undefined)
      parts.push(`<priority>${entry.priority.toFixed(1)}</priority>`);
    return `<url>${parts.join('')}</url>`;
  });
  return `${XML_HEAD}\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

export function buildSitemapIndex(urls: readonly string[]): string {
  const items = urls.map((url) => `<sitemap><loc>${xmlEscape(url)}</loc></sitemap>`);
  return `${XML_HEAD}\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join('\n')}\n</sitemapindex>\n`;
}

/** Páginas fijas e indexables. El idioma va por cookie (misma URL para es y en). */
export function staticEntries(origin: URL): SitemapEntry[] {
  return [
    { url: new URL('/', origin).toString(), changeFrequency: 'monthly', priority: 1 },
    { url: new URL('/login', origin).toString(), changeFrequency: 'yearly', priority: 0.3 },
    { url: new URL('/privacy', origin).toString(), changeFrequency: 'yearly', priority: 0.2 },
  ];
}

/** URLs de una hoja de careers: la página de cada empresa (una vez) y cada vacante pública. */
export function careersEntries(page: CareersSitemapPage, origin: URL): SitemapEntry[] {
  return [
    ...page.orgs.map((org) => ({
      url: new URL(careersPath(org.slug), origin).toString(),
      lastModified: org.lastModified,
      changeFrequency: 'daily' as const,
      priority: 0.7,
    })),
    ...page.jobs.map((job) => ({
      url: new URL(careersPath(job.slug, job.jobId), origin).toString(),
      lastModified: job.lastModified,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
  ];
}

/** Hojas del índice: las páginas fijas y una por página de careers (al menos la primera). */
export function sitemapIndexUrls(origin: URL, careersPageCount: number): string[] {
  const pages = Math.max(1, Math.min(careersPageCount, 10_000));
  return [
    new URL('/sitemaps/pages.xml', origin).toString(),
    ...Array.from({ length: pages }, (_, i) =>
      new URL(`/sitemaps/careers/${String(i)}.xml`, origin).toString(),
    ),
  ];
}

/** "3.xml" -> 3; cualquier otra cosa -> null (404). */
export function parseSitemapPage(segment: string): number | null {
  const match = /^(0|[1-9]\d{0,4})\.xml$/.exec(segment);
  return match ? Number(match[1]) : null;
}

/** Cabeceras de una respuesta XML del sitemap (caché compartida corta: lo nuevo aparece pronto). */
export const SITEMAP_HEADERS = {
  'Content-Type': 'application/xml; charset=utf-8',
  'Cache-Control': 'public, max-age=0, s-maxage=900, stale-while-revalidate=3600',
} as const;
