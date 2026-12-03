import { HttpException } from '@nestjs/common';
import type { HiringErrorCode as ErrorCode } from '@hiremind/shared';

/** Error de negocio con el código del contrato. El filtro global lo serializa como {error, message}. */
export class ApiError extends HttpException {
  constructor(
    status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super({ error: code, message }, status);
  }
}

export const badRequest = (message = 'Invalid request') =>
  new ApiError(400, 'bad_request', message);
export const invalidCredentials = () =>
  new ApiError(401, 'invalid_credentials', 'Invalid email or password');
export const unauthorized = (message = 'Authentication required') =>
  new ApiError(401, 'unauthorized', message);
export const forbidden = (message = 'Forbidden') => new ApiError(403, 'forbidden', message);
export const notFound = (message = 'Not found') => new ApiError(404, 'not_found', message);
export const conflict = (message: string) => new ApiError(409, 'conflict', message);
export const quotaExceeded = () =>
  new ApiError(429, 'quota_exceeded', 'Daily AI quota reached for this organization');
export const aiUnavailable = () =>
  new ApiError(503, 'ai_unavailable', 'AI is temporarily unavailable, try again later');
