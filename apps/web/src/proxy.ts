import { NextResponse, type NextRequest } from 'next/server';
import { loginRedirectFor } from './lib/auth/redirect';
import { candidateSignInRedirectFor } from './lib/candidate/paths';
import { isEmbedPath, parseEmbedOptions } from './lib/careers/embed';
import { EMBED_LOCALE_HEADER } from './i18n/locale';
import { buildCsp, mediaOrigins, showsCandidatePhoto } from './lib/csp';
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

  // Prefetch del router o del navegador: no lleva HTML que necesite CSP ni redirecciones (como
  // antes, cuando el matcher los saltaba), pero SÍ pasa por aquí para descartar las cabeceras
  // internas x-hm-* que mande el cliente (p. ej. el idioma forzado de la página insertable).
  if (isPrefetch(request.headers)) {
    return NextResponse.next({ request: { headers: withoutInternalHeaders(request.headers) } });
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
  // Sentry: solo el origen del ingest del DSN válido. Turnstile: su iframe solo con site key.
  const sentry = parseSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
  const turnstile = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  // Orígenes de las URLs firmadas (R2 en producción, el S3 local en desarrollo).
  const signedOrigins = mediaOrigins(process.env.MEDIA_SRC_ORIGINS);
  const csp = buildCsp({
    nonce,
    isDev: process.env.NODE_ENV === 'development',
    connectSrc: [
      process.env.NEXT_PUBLIC_API_URL,
      process.env.NEXT_PUBLIC_VOICE_WS_URL,
      sentry?.origin,
      turnstile ? TURNSTILE_ORIGIN : undefined,
    ].filter((url): url is string => Boolean(url)),
    mediaSrc: signedOrigins,
    // La foto de perfil del candidato (URL firmada corta, solo para la persona): solo en las páginas
    // que pueden mostrarla. Si se llega por navegación del cliente desde otra, la foto no carga y el
    // avatar cae a las iniciales (recargar la página la muestra).
    imgSrc: showsCandidatePhoto(pathname, embed) ? signedOrigins : [],
    // 'self' en todas las páginas: la vista previa del código para insertar (Ajustes → Página de
    // empleos) enmarca la página insertable, y una navegación del cliente conserva la CSP del
    // documento con el que se entró. Enmarcar el propio origen no abre nada: todas las páginas
    // salvo la insertable siguen con frame-ancestors 'none' y X-Frame-Options DENY.
    frameSrc: ["'self'", ...(turnstile ? [TURNSTILE_ORIGIN] : [])],
    frameAncestors: embed ? ['*'] : [],
  });

  const requestHeaders = withoutInternalHeaders(request.headers);
  requestHeaders.set('x-nonce', nonce);
  // Idioma forzado de la página insertable (?lang=es|en, lista blanca). Nadie más puede fijarlo:
  // la cabecera entrante se descarta siempre (también en los prefetch, arriba).
  if (embed) {
    const lang = parseEmbedOptions({ lang: request.nextUrl.searchParams.get('lang') }).lang;
    if (lang !== null) requestHeaders.set(EMBED_LOCALE_HEADER, lang);
  }
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

/** ¿Es un prefetch (del router de Next o del navegador)? */
export function isPrefetch(headers: Headers): boolean {
  return headers.has('next-router-prefetch') || headers.get('purpose') === 'prefetch';
}

/**
 * Copia de las cabeceras sin las internas que solo fija el proxy (idioma de la página insertable,
 * nonce de la CSP). Así ningún cliente puede inyectarlas aunque la página no pase por el resto
 * del proxy.
 */
export function withoutInternalHeaders(source: Headers): Headers {
  const headers = new Headers(source);
  headers.delete(EMBED_LOCALE_HEADER);
  headers.delete('x-nonce');
  return headers;
}

export const config = {
  matcher: [
    // /api va aparte y sin las exclusiones de prefetch: toda petición a la API debe pasar por la
    // limpieza de cabeceras x-hm-* (ver lib/edge-headers.ts).
    '/api/:path*',
    // Páginas: login, CSP con nonce. /api va en la entrada de arriba. Los prefetch también
    // entran (sin exclusión en el matcher) para descartar las cabeceras internas x-hm-*.
    '/((?!api/|_next/static|_next/image|favicon.ico|vendor|worklets|avatars).*)',
  ],
};
