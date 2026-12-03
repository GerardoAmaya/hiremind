import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTH_COOKIES,
  REFRESH_TOKEN_TTL_SECONDS,
  type ApiEnv,
} from '@hiremind/shared';
import type { CookieOptions, Response } from 'express';

// La web llega por el rewrite /api/* -> API: el navegador ve /api/v1/auth, no /v1/auth.
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

function base(env: ApiEnv): CookieOptions {
  return { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'lax' };
}

export function setSessionCookies(
  res: Response,
  env: ApiEnv,
  tokens: { accessToken: string; refreshToken: string },
): void {
  res.cookie(AUTH_COOKIES.access, tokens.accessToken, {
    ...base(env),
    path: '/',
    maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  res.cookie(AUTH_COOKIES.refresh, tokens.refreshToken, {
    ...base(env),
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
  });
}

export function clearSessionCookies(res: Response, env: ApiEnv): void {
  res.clearCookie(AUTH_COOKIES.access, { ...base(env), path: '/' });
  res.clearCookie(AUTH_COOKIES.refresh, { ...base(env), path: REFRESH_COOKIE_PATH });
}

/** Lee una cookie como string (cookie-parser tipa req.cookies como any). */
export function readCookie(cookies: unknown, name: string): string | undefined {
  if (typeof cookies !== 'object' || cookies === null) return undefined;
  const value = (cookies as Record<string, unknown>)[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
