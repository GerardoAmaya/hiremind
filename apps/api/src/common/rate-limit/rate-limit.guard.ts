import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  HttpException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { type RateLimitRule, RateLimiter } from './rate-limiter.js';

/** Políticas por endpoint sensible, por IP. */
export const RATE_LIMITS = {
  register: { limit: 10, windowSeconds: 60 * 60 },
  login: { limit: 10, windowSeconds: 60 },
  refresh: { limit: 30, windowSeconds: 60 },
  invitationPreview: { limit: 30, windowSeconds: 60 },
  invitationAccept: { limit: 10, windowSeconds: 15 * 60 },
} as const satisfies Record<string, RateLimitRule>;

/** Bloqueo tras intentos fallidos de login, por cuenta (además del límite por IP). */
export const LOGIN_FAILURE_RULE: RateLimitRule = { limit: 10, windowSeconds: 15 * 60 };

export type RateLimitPolicy = keyof typeof RATE_LIMITS;

const RATE_LIMIT_KEY = 'hm:rate-limit';
export const RateLimit = (policy: RateLimitPolicy) => SetMetadata(RATE_LIMIT_KEY, policy);

export function tooManyRequests(res: Response, retryAfterSeconds: number): HttpException {
  res.setHeader('Retry-After', String(Math.max(1, retryAfterSeconds)));
  return new HttpException({ error: 'rate_limited', message: 'Too many requests' }, 429);
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.get<RateLimitPolicy | undefined>(
      RATE_LIMIT_KEY,
      context.getHandler(),
    );
    if (policy === undefined) return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    // req.ip respeta TRUST_PROXY_HOPS: sin proxies de confianza no se cree en X-Forwarded-For.
    const key = `${policy}:${req.ip ?? 'unknown'}`;
    const result = await this.limiter.hit(key, RATE_LIMITS[policy]);
    if (!result.allowed)
      throw tooManyRequests(http.getResponse<Response>(), result.retryAfterSeconds);
    return true;
  }
}
