import type { MetadataRoute } from 'next';
import { CRAWLABLE_API_PATHS, NON_INDEXABLE_PATHS, siteUrl } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  return {
    rules: [
      { userAgent: '*', allow: ['/', ...CRAWLABLE_API_PATHS], disallow: NON_INDEXABLE_PATHS },
    ],
    sitemap: new URL('/sitemap.xml', base).toString(),
  };
}
