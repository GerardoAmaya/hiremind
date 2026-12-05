import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { parseEnv, webServerEnvSchema } from '@hiremind/shared';
import { securityHeaderRules } from './src/lib/security-headers';

// Falla al compilar si falta API_URL (las reescrituras se fijan en el build) o si
// EDGE_PROXY_SECRET es demasiado corto. El secreto lo lee src/proxy.ts en cada petición.
const serverEnv = parseEnv(webServerEnvSchema, {
  API_URL: process.env.API_URL,
  EDGE_PROXY_SECRET: process.env.EDGE_PROXY_SECRET,
});

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@hiremind/ui'],
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  headers() {
    // Área del candidato: el magic link lleva un token en la URL. Sin Referer, fuera de buscadores
    // y sin caché compartida. Van después de las comunes: con la misma clave, la última gana.
    const candidateHeaders = [
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      { key: 'Cache-Control', value: 'no-store' },
    ];
    return Promise.resolve([
      // Comunes y anti-framing (todas las rutas salvo /careers/<slug>/embed; ver security-headers).
      ...securityHeaderRules(),
      { source: '/i', headers: candidateHeaders },
      { source: '/i/:path*', headers: candidateHeaders },
      // Informe compartido: el enlace también lleva un token (mismo trato que el del candidato).
      { source: '/r', headers: candidateHeaders },
      { source: '/r/:path*', headers: candidateHeaders },
      // Links del correo de aplicación (confirmar y borrar datos): mismo trato que el magic link.
      { source: '/careers/confirm', headers: candidateHeaders },
      { source: '/careers/delete', headers: candidateHeaders },
      { source: '/privacy', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    ]);
  },
  // F4.6: el callback de la GitHub App vuelve a {WEB}/settings/github?result=… (GITHUB_SETTINGS_PATH
  // del contrato). Los ajustes viven bajo /app; la redirección conserva la query.
  redirects() {
    return Promise.resolve([
      { source: '/settings/:path*', destination: '/app/settings/:path*', permanent: false },
    ]);
  },
  // Mismo origen: el navegador llama a /api/v1/... y Next lo reenvía a la API.
  // Así las cookies httpOnly de sesión son de primera parte (SameSite=Lax) aunque la API viva aparte.
  rewrites() {
    return Promise.resolve([{ source: '/api/:path*', destination: `${serverEnv.API_URL}/:path*` }]);
  },
};

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

export default withNextIntl(nextConfig);
