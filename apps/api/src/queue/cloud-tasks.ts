import type { OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import { z } from 'zod';
import { type EnqueueOptions, InlineJobQueue, type JobDefinition, JobQueue } from './job-queue.js';

// URLs fijas de Google: nunca se arman con datos del usuario (anti-SSRF).
export const CLOUD_TASKS_API = 'https://cloudtasks.googleapis.com/v2';
export const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
/** Prefijo de las rutas HTTP de los trabajos. */
export const JOBS_ROUTE_PREFIX = '/internal/v1/jobs';

const METADATA_TIMEOUT_MS = 3_000;
const CREATE_TASK_TIMEOUT_MS = 10_000;
/** Plazo que Cloud Tasks espera la respuesta del handler (máximo 30 min para HTTP). */
const DISPATCH_DEADLINE = '900s';
const TASK_ID = /^[A-Za-z0-9_-]{1,450}$/;

/** Fallo controlado de Cloud Tasks. Sin cuerpos de respuesta (pueden traer datos internos). */
export class CloudTasksError extends Error {
  constructor(readonly reason: string) {
    super(`Cloud Tasks failed: ${reason}`);
    this.name = 'CloudTasksError';
  }
}

export interface CloudTasksConfig {
  /** projects/<id>/locations/<región>/queues/<nombre> (validado por el esquema de env). */
  queue: string;
  /** Cuenta con la que Cloud Tasks firma el token OIDC hacia la API. */
  serviceAccountEmail: string;
  /** URL pública de la API: destino de las tareas y audiencia del token OIDC. */
  publicUrl: string;
  /** Inyectable para tests (sin red). */
  fetch?: typeof fetch;
  now?: () => number;
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(10).max(4096),
  expires_in: z.number().int().positive(),
});

/**
 * Cola de producción: cada trabajo con ruta se crea como tarea HTTP de Cloud Tasks (API REST v2,
 * sin SDK) con token OIDC; los trabajos sin ruta corren en el proceso. El token de acceso sale del
 * servidor de metadatos de Cloud Run (cuenta de servicio del servicio).
 */
export class CloudTasksJobQueue extends JobQueue implements OnModuleDestroy {
  readonly dispatchesOverHttp = true;
  private readonly inline = new InlineJobQueue();
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private token: { value: string; expiresAt: number } | undefined;

  constructor(private readonly config: CloudTasksConfig) {
    super();
    this.fetchFn = config.fetch ?? fetch;
    this.now = config.now ?? Date.now;
  }

  override register<P>(definition: JobDefinition<P>): void {
    super.register(definition);
    if (definition.route === undefined) this.inline.register(definition);
  }

  /** Apagado ordenado: espera los trabajos que corren en el proceso. */
  onModuleDestroy(): Promise<void> {
    return this.inline.onModuleDestroy();
  }

  async enqueue(name: string, payload: unknown, options: EnqueueOptions = {}): Promise<void> {
    const definition = this.definitions.get(name);
    if (definition === undefined) throw new Error(`Unknown job ${name}`);
    if (definition.route === undefined) {
      await this.inline.enqueue(name, payload, options);
      return;
    }
    const taskId = options.dedupeKey;
    if (taskId !== undefined && !TASK_ID.test(taskId)) throw new Error('Invalid dedupe key');
    const body = {
      task: {
        ...(taskId === undefined ? {} : { name: `${this.config.queue}/tasks/${taskId}` }),
        ...(options.runAt === undefined ? {} : { scheduleTime: options.runAt.toISOString() }),
        dispatchDeadline: DISPATCH_DEADLINE,
        httpRequest: {
          httpMethod: 'POST',
          url: `${this.config.publicUrl}${JOBS_ROUTE_PREFIX}/${definition.route}`,
          headers: { 'Content-Type': 'application/json' },
          body: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
          oidcToken: {
            serviceAccountEmail: this.config.serviceAccountEmail,
            audience: this.config.publicUrl,
          },
        },
      },
    };
    let response: Response;
    try {
      response = await this.fetchFn(`${CLOUD_TASKS_API}/${this.config.queue}/tasks`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await this.accessToken()}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(CREATE_TASK_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof CloudTasksError) throw error;
      throw new CloudTasksError('create_request_failed');
    }
    // 409: ya existe una tarea con ese nombre (deduplicación): no es un error.
    if (response.status === 409) return;
    if (!response.ok) throw new CloudTasksError(`create_status_${String(response.status)}`);
  }

  /** Token de la cuenta de servicio del servicio, con caché hasta 60 s antes de vencer. */
  private async accessToken(): Promise<string> {
    if (this.token !== undefined && this.token.expiresAt > this.now()) return this.token.value;
    let response: Response;
    try {
      response = await this.fetchFn(METADATA_TOKEN_URL, {
        headers: { 'Metadata-Flavor': 'Google' },
        redirect: 'error',
        signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
      });
    } catch {
      throw new CloudTasksError('metadata_request_failed');
    }
    if (!response.ok) throw new CloudTasksError(`metadata_status_${String(response.status)}`);
    const parsed = tokenResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new CloudTasksError('metadata_response_invalid');
    this.token = {
      value: parsed.data.access_token,
      expiresAt: this.now() + Math.max(0, parsed.data.expires_in - 60) * 1000,
    };
    return this.token.value;
  }
}

/**
 * Elige la cola según el entorno: con CLOUD_TASKS_QUEUE, Cloud Tasks (exige también la cuenta de
 * servicio y la URL pública, o la API no arranca); sin ella, la cola en el proceso.
 */
export function createJobQueue(env: ApiEnv): JobQueue {
  if (env.CLOUD_TASKS_QUEUE === undefined) return new InlineJobQueue();
  if (env.CLOUD_TASKS_SA_EMAIL === undefined || env.API_PUBLIC_URL === undefined) {
    throw new Error('CLOUD_TASKS_QUEUE requires CLOUD_TASKS_SA_EMAIL and API_PUBLIC_URL');
  }
  return new CloudTasksJobQueue({
    queue: env.CLOUD_TASKS_QUEUE,
    serviceAccountEmail: env.CLOUD_TASKS_SA_EMAIL,
    publicUrl: env.API_PUBLIC_URL,
  });
}
