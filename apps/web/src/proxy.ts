import { NextResponse, type NextRequest } from 'next/server';
import { loginRedirectFor } from './lib/auth/redirect';
import { buildCsp, mediaOrigins } from './lib/csp';

export function proxy(request: NextRequest) {
  // Rutas privadas sin cookie de sesión: directo al login (la autorización real la hace la API).
  const loginUrl = loginRedirectFor(request.nextUrl.pathname, request.nextUrl.search, (name) =>
    request.cookies.has(name),
  );
  if (loginUrl) {
    return NextResponse.redirect(new URL(loginUrl, request.url));
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = buildCsp({
    nonce,
    isDev: process.env.NODE_ENV === 'development',
    connectSrc: [process.env.NEXT_PUBLIC_API_URL, process.env.NEXT_PUBLIC_VOICE_WS_URL].filter(
      (url): url is string => Boolean(url),
    ),
    mediaSrc: mediaOrigins(process.env.MEDIA_SRC_ORIGINS),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      // /api queda fuera: lo reescribe next.config hacia la API y no lleva HTML (ni CSP con nonce).
      source: '/((?!api/|_next/static|_next/image|favicon.ico|vendor|worklets|avatars).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
