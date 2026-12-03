import { Logger, type OnModuleDestroy } from '@nestjs/common';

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
}

/**
 * Cola de trabajos detrás de una interfaz: hoy en memoria (un proceso), en F3 BullMQ sobre Redis.
 * Los payloads solo llevan ids, nunca PII.
 */
export abstract class JobQueue {
  abstract register<P>(definition: JobDefinition<P>): void;
  abstract enqueue(name: string, payload: unknown): Promise<void>;
}

export interface InMemoryJobQueueOptions {
  /** Espera base del backoff exponencial (x4 por intento). */
  baseDelayMs?: number;
}

export class InMemoryJobQueue extends JobQueue implements OnModuleDestroy {
  private readonly logger = new Logger('JobQueue');
  // Las definiciones se guardan con payload desconocido; enqueue solo recibe lo que registró el dueño.
  private readonly definitions = new Map<string, JobDefinition<unknown>>();
  private readonly pending = new Set<Promise<void>>();
  private readonly baseDelayMs: number;
  private stopped = false;

  constructor(options: InMemoryJobQueueOptions = {}) {
    super();
    this.baseDelayMs = options.baseDelayMs ?? 2_000;
  }

  register<P>(definition: JobDefinition<P>): void {
    if (this.definitions.has(definition.name)) {
      throw new Error(`Job ${definition.name} already registered`);
    }
    this.definitions.set(definition.name, definition);
  }

  enqueue(name: string, payload: unknown): Promise<void> {
    const definition = this.definitions.get(name);
    if (definition === undefined) return Promise.reject(new Error(`Unknown job ${name}`));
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

  stop(): void {
    this.stopped = true;
  }

  /** Apagado de Nest: no se agendan más reintentos y se espera lo que está corriendo. */
  async onModuleDestroy(): Promise<void> {
    this.stop();
    await this.drain();
  }

  private async run(definition: JobDefinition<unknown>, payload: unknown): Promise<void> {
    for (let attempt = 1; attempt <= definition.attempts; attempt += 1) {
      try {
        await definition.handle(payload, attempt);
        return;
      } catch (error) {
        const retry =
          !this.stopped && attempt < definition.attempts && definition.isRetryable(error);
        // Solo el nombre del error: el mensaje podría traer PII o detalles del proveedor.
        this.logger.warn(
          `Job ${definition.name} attempt ${String(attempt)} failed (${error instanceof Error ? error.name : 'UnknownError'})${retry ? ', retrying' : ''}`,
        );
        if (!retry) {
          await definition.onFailure(payload, error).catch((failure: unknown) => {
            this.logger.error(
              `Job ${definition.name} failure handler failed (${failure instanceof Error ? failure.name : 'UnknownError'})`,
            );
          });
          return;
        }
        await delay(this.baseDelayMs * 4 ** (attempt - 1));
      }
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    // unref: un reintento pendiente no impide que el proceso termine.
    setTimeout(resolve, ms).unref();
  });
}
