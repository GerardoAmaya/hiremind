import { Logger, type OnModuleDestroy } from '@nestjs/common';
import type { z } from 'zod';

/** Definición de un trabajo en segundo plano. */
export interface JobDefinition<P> {
  name: string;
  handle(payload: P, attempt: number): Promise<void>;
  /** Si el error permite reintentar (p. ej. proveedor caído o timeout). */
  isRetryable(error: unknown): boolean;
  /** Se llama una sola vez cuando el trabajo falla sin más reintentos. */
  onFailure(payload: P, error: unknown): Promise<void>;
  /** Intentos totales (1 = sin reintentos). */
  attempts: number;
  /**
   * Ruta HTTP bajo /internal/v1/jobs/ por la que Cloud Tasks entrega el trabajo (F3). Sin ruta, el
   * trabajo corre siempre en el proceso, también en producción.
   */
  route?: string;
  /** Lista blanca del payload que llega por HTTP. Obligatoria si hay `route`. */
  schema?: z.ZodType<P>;
}

export interface EnqueueOptions {
  /**
   * Clave de deduplicación (nombre de la tarea en Cloud Tasks): dos encolados con la misma clave
   * producen una sola ejecución. Solo [A-Za-z0-9_-].
   */
  dedupeKey?: string;
  /**
   * Hora a partir de la cual corre el trabajo (F4: cierre del reto al vencer el plazo). Cloud
   * Tasks lo guarda como scheduleTime; la cola en proceso usa un temporizador.
   */
  runAt?: Date;
}

/** Resultado de un intento: terminado, reintentar más tarde o fallido sin más reintentos. */
export type AttemptOutcome = 'done' | 'retry' | 'failed';

const logger = new Logger('JobQueue');

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

/**
 * Ejecuta UN intento de un trabajo. Si falla sin poder reintentar, llama a `onFailure` (una vez).
 * Lo comparten la cola en proceso y la ruta HTTP de Cloud Tasks.
 */
export async function runJobAttempt<P>(
  definition: JobDefinition<P>,
  payload: P,
  attempt: number,
  canRetry = true,
): Promise<AttemptOutcome> {
  try {
    await definition.handle(payload, attempt);
    return 'done';
  } catch (error) {
    const retry = canRetry && attempt < definition.attempts && definition.isRetryable(error);
    // Solo el nombre del error: el mensaje podría traer PII o detalles del proveedor.
    logger.warn(
      `Job ${definition.name} attempt ${String(attempt)} failed (${errorName(error)})${retry ? ', retrying' : ''}`,
    );
    if (retry) return 'retry';
    await definition.onFailure(payload, error).catch((failure: unknown) => {
      logger.error(`Job ${definition.name} failure handler failed (${errorName(failure)})`);
    });
    return 'failed';
  }
}

/**
 * Cola de trabajos detrás de una interfaz. Producción: Cloud Tasks (Cloud Run escala a cero y
 * limita la CPU fuera de un request, así que el trabajo llega como un request HTTP). Local y
 * tests: en el proceso. Los payloads solo llevan ids, nunca PII.
 */
export abstract class JobQueue {
  // Las definiciones se guardan con payload desconocido; enqueue solo recibe lo que registró el dueño.
  protected readonly definitions = new Map<string, JobDefinition<unknown>>();

  /** true si los trabajos con ruta llegan por HTTP (Cloud Tasks); si no, la ruta HTTP da 404. */
  abstract readonly dispatchesOverHttp: boolean;

  register<P>(definition: JobDefinition<P>): void {
    if (this.definitions.has(definition.name)) {
      throw new Error(`Job ${definition.name} already registered`);
    }
    if (definition.route !== undefined && definition.schema === undefined) {
      throw new Error(`Job ${definition.name} has a route but no payload schema`);
    }
    this.definitions.set(definition.name, definition);
  }

  /** Definición que atiende una ruta HTTP de trabajos (Cloud Tasks). */
  definitionForRoute(route: string): JobDefinition<unknown> | undefined {
    for (const definition of this.definitions.values()) {
      if (definition.route !== undefined && definition.route === route) return definition;
    }
    return undefined;
  }

  abstract enqueue(name: string, payload: unknown, options?: EnqueueOptions): Promise<void>;
}

export interface InlineJobQueueOptions {
  /** Espera base del backoff exponencial (x4 por intento). */
  baseDelayMs?: number;
}

/** Mayor espera que admite setTimeout (~24,8 días). */
const MAX_TIMER_MS = 2_147_483_647;

interface ScheduledJob {
  name: string;
  payload: unknown;
  runAt: Date;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Cola en el proceso (local y tests): corre el trabajo en segundo plano con reintentos. Los
 * trabajos programados (`runAt`) viven en memoria: un reinicio los pierde, por eso cada dueño
 * tiene su red de seguridad (p. ej. el cierre del reto se reencola al leerlo vencido).
 */
export class InlineJobQueue extends JobQueue implements OnModuleDestroy {
  readonly dispatchesOverHttp = false;
  private readonly pending = new Set<Promise<void>>();
  private readonly scheduled = new Map<string, ScheduledJob>();
  private scheduleSeq = 0;
  private readonly baseDelayMs: number;
  private stopped = false;

  constructor(options: InlineJobQueueOptions = {}) {
    super();
    this.baseDelayMs = options.baseDelayMs ?? 2_000;
  }

  enqueue(name: string, payload: unknown, options: EnqueueOptions = {}): Promise<void> {
    const definition = this.definitions.get(name);
    if (definition === undefined) return Promise.reject(new Error(`Unknown job ${name}`));
    const waitMs = options.runAt === undefined ? 0 : options.runAt.getTime() - Date.now();
    if (waitMs > 0) {
      // La clave de deduplicación evita dos temporizadores para el mismo trabajo.
      const key = options.dedupeKey ?? `job-${String((this.scheduleSeq += 1))}`;
      if (this.scheduled.has(key) || this.stopped) return Promise.resolve();
      const timer = setTimeout(
        () => {
          this.scheduled.delete(key);
          void this.enqueue(name, payload);
        },
        Math.min(waitMs, MAX_TIMER_MS),
      );
      // unref: un trabajo programado no impide que el proceso termine.
      timer.unref();
      this.scheduled.set(key, { name, payload, runAt: options.runAt ?? new Date(), timer });
      return Promise.resolve();
    }
    const run = this.run(definition, payload).finally(() => {
      this.pending.delete(run);
    });
    this.pending.add(run);
    return Promise.resolve();
  }

  /** Espera a que terminen todos los trabajos en curso (tests y apagado ordenado). */
  async drain(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending]);
    }
  }

  /** Trabajos programados pendientes (tests). */
  scheduledJobs(): { key: string; name: string; payload: unknown; runAt: Date }[] {
    return [...this.scheduled].map(([key, job]) => ({
      key,
      name: job.name,
      payload: job.payload,
      runAt: job.runAt,
    }));
  }

  /** Corre ya los trabajos programados (tests: simula que llegó la hora). */
  async fireScheduled(name?: string): Promise<void> {
    for (const [key, job] of [...this.scheduled]) {
      if (name !== undefined && job.name !== name) continue;
      clearTimeout(job.timer);
      this.scheduled.delete(key);
      await this.enqueue(job.name, job.payload);
    }
    await this.drain();
  }

  stop(): void {
    this.stopped = true;
    for (const job of this.scheduled.values()) clearTimeout(job.timer);
    this.scheduled.clear();
  }

  /** Apagado de Nest: no se agendan más reintentos y se espera lo que está corriendo. */
  async onModuleDestroy(): Promise<void> {
    this.stop();
    await this.drain();
  }

  private async run(definition: JobDefinition<unknown>, payload: unknown): Promise<void> {
    for (let attempt = 1; attempt <= definition.attempts; attempt += 1) {
      const outcome = await runJobAttempt(definition, payload, attempt, !this.stopped);
      if (outcome !== 'retry') return;
      await delay(this.baseDelayMs * 4 ** (attempt - 1));
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    // unref: un reintento pendiente no impide que el proceso termine.
    setTimeout(resolve, ms).unref();
  });
}
