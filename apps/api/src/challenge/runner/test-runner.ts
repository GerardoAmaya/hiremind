import { spawn } from 'node:child_process';
import { isAbsolute, resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { runnerRequestSchema, type RunnerRequest } from '@hiremind/shared';
import type { GitHubGateway } from '../github/github.gateway.js';

/** El runner no está disponible (modo sin configurar): el motor responde 503. */
export class RunnerUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`Test runner unavailable: ${reason}`);
    this.name = 'RunnerUnavailableError';
  }
}

/**
 * Sandbox de los tests ocultos detrás de una interfaz. `dispatch` solo encarga la corrida: el
 * resultado llega después, firmado, a POST /internal/v1/runner/runs/:runId/result.
 * La solicitud lleva solo URLs firmadas y el callback, nunca secretos.
 */
export abstract class TestRunner {
  abstract readonly mode: 'github' | 'local' | 'fake' | 'unconfigured';
  abstract readonly configured: boolean;
  abstract dispatch(request: RunnerRequest): Promise<void>;
}

/** Workflow del runner en GitHub Actions (input único `request`). */
export const RUNNER_WORKFLOW = 'run.yml';

/** Codifica la solicitud como input del workflow: base64url(JSON). */
export function encodeRunnerRequest(request: RunnerRequest): string {
  return Buffer.from(JSON.stringify(runnerRequestSchema.parse(request)), 'utf8').toString(
    'base64url',
  );
}

/** Producción: workflow_dispatch en el repo del runner con la GitHub App. */
export class GithubActionsRunner extends TestRunner {
  readonly mode = 'github';
  readonly configured = true;

  constructor(
    private readonly github: GitHubGateway,
    private readonly runnerRepo: string,
  ) {
    super();
  }

  dispatch(request: RunnerRequest): Promise<void> {
    return this.github.dispatchWorkflow(this.runnerRepo, RUNNER_WORKFLOW, {
      request: encodeRunnerRequest(request),
    });
  }
}

/** Desarrollo local: `node <RUNNER_LOCAL_COMMAND> run` con la solicitud por stdin. */
export class LocalProcessRunner extends TestRunner {
  readonly mode = 'local';
  readonly configured = true;
  private readonly logger = new Logger('LocalProcessRunner');
  private readonly command: string;

  constructor(command: string, cwd = process.cwd()) {
    super();
    // Ruta validada por el esquema de env; relativa a la raíz desde la que arranca la API.
    this.command = isAbsolute(command) ? command : resolve(cwd, command);
  }

  dispatch(request: RunnerRequest): Promise<void> {
    const payload = JSON.stringify(runnerRequestSchema.parse(request));
    return new Promise((resolveDispatch, reject) => {
      // Sin shell y con argumentos en un arreglo: nada de la solicitud llega a una línea de comando.
      const child = spawn(process.execPath, [this.command, 'run'], {
        stdio: ['pipe', 'ignore', 'ignore'],
        shell: false,
        windowsHide: true,
      });
      child.once('error', (error) => {
        reject(new RunnerUnavailableError(error.name));
      });
      child.once('spawn', () => {
        child.stdin.end(payload);
        resolveDispatch();
      });
      child.once('exit', (code) => {
        // Solo el código de salida: la salida del runner puede traer código del candidato.
        if (code !== 0) this.logger.warn(`Local runner exited with code ${String(code)}`);
      });
    });
  }
}

/** Tests: guarda las solicitudes; el test entrega los resultados por el callback firmado. */
export class FakeRunner extends TestRunner {
  readonly mode = 'fake';
  readonly configured = true;
  readonly requests: RunnerRequest[] = [];
  /** Si se define, falla la próxima solicitud con este error. */
  failNext: Error | undefined;

  dispatch(request: RunnerRequest): Promise<void> {
    if (this.failNext !== undefined) {
      const error = this.failNext;
      this.failNext = undefined;
      return Promise.reject(error);
    }
    this.requests.push(runnerRequestSchema.parse(request));
    return Promise.resolve();
  }
}

/** Modo elegido sin su configuración (sin CLI local o sin App/repo del runner). */
export class UnconfiguredRunner extends TestRunner {
  readonly mode = 'unconfigured';
  readonly configured = false;

  constructor(private readonly reason: string) {
    super();
  }

  dispatch(): Promise<void> {
    return Promise.reject(new RunnerUnavailableError(this.reason));
  }
}
