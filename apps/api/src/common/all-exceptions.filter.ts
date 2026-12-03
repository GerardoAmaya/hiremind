import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { ErrorCode, ErrorResponse } from '@hiremind/shared';
import type { Response } from 'express';
import { ApiError } from './api-error.js';

const STATUS_CODES: Record<number, ErrorCode> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'bad_request',
  415: 'bad_request',
  429: 'rate_limited',
};

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  bad_request: 'Invalid request',
  invalid_credentials: 'Invalid email or password',
  unauthorized: 'Authentication required',
  forbidden: 'Forbidden',
  not_found: 'Not found',
  conflict: 'Conflict',
  rate_limited: 'Too many requests',
  internal: 'Internal server error',
};

// Errores de express/body-parser (JSON mal formado, cuerpo demasiado grande) traen `status`.
function clientErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  const { status } = error;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

/**
 * Toda respuesta de error sale como {error, message}: sin stack trace ni detalles internos.
 * En el log del servidor solo va el nombre y el stack del error, nunca el cuerpo del request.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    let status = 500;
    let body: ErrorResponse;

    if (exception instanceof ApiError) {
      status = exception.getStatus();
      body = { error: exception.code, message: exception.message };
    } else if (exception instanceof HttpException || clientErrorStatus(exception) !== undefined) {
      status =
        exception instanceof HttpException
          ? exception.getStatus()
          : (clientErrorStatus(exception) ?? 400);
      const code = STATUS_CODES[status] ?? (status < 500 ? 'bad_request' : 'internal');
      body = { error: code, message: DEFAULT_MESSAGES[code] };
    } else {
      body = { error: 'internal', message: DEFAULT_MESSAGES.internal };
    }

    if (status >= 500) {
      const err = exception instanceof Error ? exception : undefined;
      // El mensaje puede incluir valores de la consulta (PII): se registran solo nombre, código y frames.
      const code = (err as { code?: unknown } | undefined)?.code;
      const frames = err?.stack?.split('\n').slice(1).join('\n');
      this.logger.error(
        `${err?.name ?? 'UnknownError'}${typeof code === 'string' ? ` (${code})` : ''}`,
        frames,
      );
      status = 500;
      body = { error: 'internal', message: DEFAULT_MESSAGES.internal };
    }

    if (!res.headersSent) res.status(status).json(body);
  }
}
