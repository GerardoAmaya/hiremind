import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  Headers,
  HttpCode,
  Injectable,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiError, notFound, unauthorized } from '../common/api-error.js';
import { CloudTasksTokenVerifier } from './cloud-tasks-oidc.js';
import { JobQueue, runJobAttempt } from './job-queue.js';

/**
 * Solo Cloud Tasks: con la cola en proceso la ruta no existe (404); con Cloud Tasks exige el token
 * OIDC de Google emitido para la cuenta de servicio configurada.
 */
@Injectable()
export class CloudTasksGuard implements CanActivate {
  constructor(
    private readonly queue: JobQueue,
    private readonly verifier: CloudTasksTokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.queue.dispatchesOverHttp) throw notFound();
    const header = context.switchToHttp().getRequest<Request>().headers.authorization;
    const match = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(header ?? '');
    if (match?.[1] === undefined || !(await this.verifier.verify(match[1]))) throw unauthorized();
    return true;
  }
}

/** Reintentos que ya hizo Cloud Tasks (0 en el primer intento). */
function retryCount(header: string | undefined): number {
  const value = Number(header ?? '0');
  return Number.isInteger(value) && value >= 0 && value <= 10_000 ? value : 0;
}

/**
 * Entrega HTTP de los trabajos (Cloud Tasks -> API). Un fallo transitorio responde 503 para que
 * Cloud Tasks reintente; al agotar los intentos se marca el fallo y se responde 204 (sin tormenta
 * de reintentos).
 */
@Controller('internal/v1/jobs')
@UseGuards(CloudTasksGuard)
export class InternalJobsController {
  constructor(private readonly queue: JobQueue) {}

  @Post(':route')
  @HttpCode(204)
  async run(
    @Req() req: Request,
    @Headers('x-cloudtasks-taskretrycount') retries: string | undefined,
  ): Promise<void> {
    const route = req.params.route;
    const definition = typeof route === 'string' ? this.queue.definitionForRoute(route) : undefined;
    if (definition?.schema === undefined) throw notFound();
    const payload = definition.schema.safeParse(req.body);
    // Payload inválido: no tiene sentido reintentar. 204 para que Cloud Tasks no insista.
    if (!payload.success) return;
    const outcome = await runJobAttempt(definition, payload.data, retryCount(retries) + 1);
    if (outcome === 'retry') throw new ApiError(503, 'internal', 'Job will be retried');
  }
}
