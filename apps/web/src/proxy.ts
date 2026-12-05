import { NextResponse, type NextRequest } from 'next/server';
import { loginRedirectFor } from './lib/auth/redirect';
import { candidateSignInRedirectFor } from './lib/candidate/paths';
import { isEmbedPath, parseEmbedOptions } from './lib/careers/embed';
import { EMBED_LOCALE_HEADER } from './i18n/locale';
import { buildCsp, mediaOrigins } from './lib/csp';
import { TURNSTILE_ORIGIN } from './lib/demo/turnstile';
import { apiRequestHeaders } from './lib/edge-headers';
import { parseSentryDsn } from './lib/sentry/dsn';

export function proxy(request: NextRequest) {
  // /api/* lo reescribe next.config hacia la API: sin HTML ni CSP, solo las cabeceras de borde
  // (secreto compartido + IP real del cliente) para que la API limite por la IP correcta.
  if (request.nextUrl.pathname.startsWith('/api/')) {
    const headers = apiRequestHeaders(request.headers, {
      secret: process.env.EDGE_PROXY_SECRET,
      onVercel: process.env.VERCEL === '1',
    });
    return NextResponse.next({ request: { headers } });
  }

  // Rutas privadas sin cookie de sesión: directo al login (la autorización real la hace la API).
  const loginUrl = loginRedirectFor(request.nextUrl.pathname, request.nextUrl.search, (name) =>
    request.cookies.has(name),
  );
  if (loginUrl) {
    return NextResponse.redirect(new URL(loginUrl, request.url));
  }
  // Cuenta de candidato: otro reino, otras cookies (hm_ca / pista hm_cah), otra página de entrada.
  const candidateSignIn = candidateSignInRedirectFor(request.nextUrl.pathname, (name) =>
    request.cookies.has(name),
  );
  if (candidateSignIn) {
    return NextResponse.redirect(new URL(candidateSignIn, request.url));
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const pathname = request.nextUrl.pathname;
  // Página insertable de vacantes: la única que otros sitios pueden enmarcar.
  const embed = isEmbedPath(pathname);
  // Vista previa del código para insertar (Ajustes → Página de empleos): un iframe del propio sitio.
  const embedPreview = pathname === '/app/settings/careers';
  // Sentry: solo el origen del ingest del DSN válido. Turnstile: su iframe solo con site key.
  const sentry = parseSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
  const turnstile = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const csp = buildCsp({
    nonce,
    isDev: process.env.NODE_ENV === 'development',
    connectSrc: [
      process.env.NEXT_PUBLIC_API_URL,
      process.env.NEXT_PUBLIC_VOICE_WS_URL,
      sentry?.origin,
      turnstile ? TURNSTILE_ORIGIN : undefined,
    ].filter((url): url is string => Boolean(url)),
    mediaSrc: mediaOrigins(process.env.MEDIA_SRC_ORIGINS),
    frameSrc: [...(turnstile ? [TURNSTILE_ORIGIN] : []), ...(embedPreview ? ["'self'"] : [])],
    frameAncestors: embed ? ['*'] : [],
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  // Idioma forzado de la página insertable (?lang=es|en, lista blanca). Nadie más puede fijarlo:
  // la cabecera entrante se descarta siempre.
  requestHeaders.delete(EMBED_LOCALE_HEADER);
  if (embed) {
    const lang = parseEmbedOptions({ lang: request.nextUrl.searchParams.get('lang') }).lang;
    if (lang !== null) requestHeaders.set(EMBED_LOCALE_HEADER, lang);
  }
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    // /api va aparte y sin las exclusiones de prefetch: toda petición a la API debe pasar por la
    // limpieza de cabeceras x-hm-* (ver lib/edge-headers.ts).
    '/api/:path*',
    {
      // Páginas: login, CSP con nonce. /api va en la entrada de arriba.
      source: '/((?!api/|_next/static|_next/image|favicon.ico|vendor|worklets|avatars).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
