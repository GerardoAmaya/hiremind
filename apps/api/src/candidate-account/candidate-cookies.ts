import {
  CANDIDATE_ACCESS_TTL_SECONDS,
  CANDIDATE_ACCOUNT_COOKIES,
  CANDIDATE_REFRESH_TTL_SECONDS,
  type ApiEnv,
} from '@hiremind/shared';
import type { CookieOptions, Response } from 'express';

// Rutas vistas por el navegador tras el rewrite /api/* -> API.
export const CANDIDATE_REFRESH_COOKIE_PATH = '/api/v1/candidate-auth';
export const CANDIDATE_GOOGLE_COOKIE_PATH = '/api/v1/candidate-auth/google';

/** httpOnly + Secure (producción) + SameSite=Lax: igual que las cookies de empresa. */
export function candidateCookieBase(env: ApiEnv): CookieOptions {
  return { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'lax' };
}

export function setCandidateSessionCookies(
  res: Response,
  env: ApiEnv,
  tokens: { accessToken: string; refreshToken: string },
): void {
  res.cookie(CANDIDATE_ACCOUNT_COOKIES.access, tokens.accessToken, {
    ...candidateCookieBase(env),
    path: '/',
    maxAge: CANDIDATE_ACCESS_TTL_SECONDS * 1000,
  });
  res.cookie(CANDIDATE_ACCOUNT_COOKIES.refresh, tokens.refreshToken, {
    ...candidateCookieBase(env),
    path: CANDIDATE_REFRESH_COOKIE_PATH,
    maxAge: CANDIDATE_REFRESH_TTL_SECONDS * 1000,
  });
  // Pista legible por la web (sin httpOnly a propósito): solo dice "hay sesión probable".
  res.cookie(CANDIDATE_ACCOUNT_COOKIES.hint, '1', {
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: CANDIDATE_REFRESH_TTL_SECONDS * 1000,
  });
}

export function clearCandidateSessionCookies(res: Response, env: ApiEnv): void {
  res.clearCookie(CANDIDATE_ACCOUNT_COOKIES.access, { ...candidateCookieBase(env), path: '/' });
  res.clearCookie(CANDIDATE_ACCOUNT_COOKIES.refresh, {
    ...candidateCookieBase(env),
    path: CANDIDATE_REFRESH_COOKIE_PATH,
  });
  res.clearCookie(CANDIDATE_ACCOUNT_COOKIES.hint, {
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}
