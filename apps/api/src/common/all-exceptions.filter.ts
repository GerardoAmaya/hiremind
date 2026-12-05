import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { AiError } from '@hiremind/ai';
import { InvalidTransitionError, type HiringErrorCode as ErrorCode } from '@hiremind/shared';
import type { Response } from 'express';
import { captureUnexpected } from '../observability/sentry.js';
import { OrgAiBudgetError } from '../platform/org-policy.errors.js';
import {
  ApiError,
  aiBudgetExceeded,
  aiUnavailable,
  conflict,
  quotaExceeded,
  type ErrorCode as AnyErrorCode,
} from './api-error.js';

interface ErrorResponse {
  error: AnyErrorCode;
  message: string;
}

const STATUS_CODES: Record<number, ErrorCode> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'bad_request',
  415: 'bad_request',
  422: 'validation_failed',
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
  quota_exceeded: 'Quota exceeded',
  ai_unavailable: 'AI is temporarily unavailable',
  validation_failed: 'Validation failed',
  candidate_archived: 'The candidate is archived',
  decision_not_allowed: 'This decision is not allowed now',
  challenge_not_applicable: 'This job has no code challenge',
  internal: 'Internal server error',
};

// Errores de express/body-parser (JSON mal formado, cuerpo demasiado grande) traen `status`.
function clientErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  const { status } = error;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

/**
 * Errores de dominio que no son HTTP: la IA (cuota de la empresa -> 429; proveedor caído, tope global
 * o salida inválida -> 503) y la máquina de estados (409). El cliente nunca ve el detalle del proveedor.
 */
function translateDomainError(error: unknown): unknown {
  // F8: tope mensual de IA de la empresa (antes que AiError: es una subclase).
  if (error instanceof OrgAiBudgetError) return aiBudgetExceeded();
  if (error instanceof AiError) {
    return error.code === 'quota_exceeded' ? quotaExceeded() : aiUnavailable();
  }
  if (error instanceof InvalidTransitionError) {
    return conflict('The interview is not in a state that allows this action');
  }
  return error;
}

/**
 * Toda respuesta de error sale como {error, message}: sin stack trace ni detalles internos.
 * En el log del servidor solo va el nombre y el stack del error, nunca el cuerpo del request.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(rawException: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const exception = translateDomainError(rawException);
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

    // Un ApiError 5xx (p. ej. 503 ai_unavailable) es una respuesta controlada: sale tal cual.
    if (status >= 500 && !(exception instanceof ApiError)) {
      const err = exception instanceof Error ? exception : undefined;
      // El mensaje puede incluir valores de la consulta (PII): se registran solo nombre, código y frames.
      const code = (err as { code?: unknown } | undefined)?.code;
      const frames = err?.stack?.split('\n').slice(1).join('\n');
      this.logger.error(
        `${err?.name ?? 'UnknownError'}${typeof code === 'string' ? ` (${code})` : ''}`,
        frames,
      );
      // F8: a Sentry (si está configurado) con el limpiador de PII; nunca al cliente.
      captureUnexpected(exception);
      status = 500;
      body = { error: 'internal', message: DEFAULT_MESSAGES.internal };
    }

    if (!res.headersSent) res.status(status).json(body);
  }
}
