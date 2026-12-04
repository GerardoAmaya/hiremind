import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site';

// Solo páginas públicas e indexables. El idioma va por cookie (misma URL para es y en).
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return [
    { url: new URL('/', base).toString(), changeFrequency: 'monthly', priority: 1 },
    { url: new URL('/login', base).toString(), changeFrequency: 'yearly', priority: 0.3 },
    { url: new URL('/privacy', base).toString(), changeFrequency: 'yearly', priority: 0.2 },
  ];
}
