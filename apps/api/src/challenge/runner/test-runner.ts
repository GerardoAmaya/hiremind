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

  /**
   * Aviso de una corrida que el runner aceptó pero nunca reportará (p. ej. el proceso local salió
   * con 2 = solicitud o env inválidos). Quien lo registra marca la corrida como error.
   */
  protected undeliverable: RunUndeliverableHandler | undefined;

  onUndeliverable(handler: RunUndeliverableHandler): void {
    this.undeliverable = handler;
  }
}

export type RunUndeliverableHandler = (runId: string, reason: string) => Promise<void>;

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

/** Salidas del CLI del runner (apps/runner/src/cli.ts). */
export const RUNNER_EXIT = { delivered: 0, internal: 1, invalid: 2, undeliverable: 3 } as const;

/** Secretos que el proceso local del runner necesita; nada más del entorno de la API. */
export interface LocalRunnerSecrets {
  hiddenTestsKey: string;
  sharedSecret: string;
  githubToken?: string;
}

/** Variables del sistema que se heredan (sin ellas `node`/`pnpm` no arrancan). */
const INHERITED_ENV = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'SystemRoot', 'TEMP', 'TMP'] as const;

/** Entorno mínimo del runner local: sistema + sus dos secretos + http permitido (localhost). */
export function localRunnerEnv(
  secrets: LocalRunnerSecrets,
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of INHERITED_ENV) {
    const value = source[name];
    if (value !== undefined) env[name] = value;
  }
  env.NODE_ENV = 'development';
  env.HIDDEN_TESTS_KEY = secrets.hiddenTestsKey;
  env.RUNNER_SHARED_SECRET = secrets.sharedSecret;
  // Solo en local: el callback y las URLs firmadas de MinIO/SeaweedFS son http://localhost.
  env.RUNNER_ALLOW_INSECURE_HTTP = '1';
  if (secrets.githubToken !== undefined) env.GITHUB_TOKEN = secrets.githubToken;
  return env;
}

/** Desarrollo local: `node <RUNNER_LOCAL_COMMAND> run` con la solicitud por stdin. */
export class LocalProcessRunner extends TestRunner {
  readonly mode = 'local';
  readonly configured = true;
  private readonly logger = new Logger('LocalProcessRunner');
  private readonly command: string;

  constructor(
    command: string,
    private readonly secrets: LocalRunnerSecrets,
    cwd = process.cwd(),
    private readonly execPath = process.execPath,
  ) {
    super();
    // Ruta validada por el esquema de env; relativa a la raíz desde la que arranca la API.
    this.command = isAbsolute(command) ? command : resolve(cwd, command);
  }

  dispatch(request: RunnerRequest): Promise<void> {
    const parsed = runnerRequestSchema.safeParse(request);
    if (!parsed.success) return Promise.reject(new RunnerUnavailableError('invalid_request'));
    const payload = JSON.stringify(parsed.data);
    return new Promise((resolveDispatch, reject) => {
      // Sin shell y con argumentos en un arreglo: nada de la solicitud llega a una línea de comando.
      // Entorno explícito y mínimo: el runner ejecuta código generado y no ve otros secretos.
      const child = spawn(this.execPath, [this.command, 'run'], {
        stdio: ['pipe', 'ignore', 'ignore'],
        shell: false,
        windowsHide: true,
        env: localRunnerEnv(this.secrets),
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
        if (code === RUNNER_EXIT.delivered) return;
        this.logger.warn(`Local runner exited with code ${String(code)}`);
        // 1 = error interno ya reportado por el callback. 2/3 (o señal): nadie lo reportó.
        if (code === RUNNER_EXIT.internal) return;
        const reason = code === RUNNER_EXIT.invalid ? 'runner_rejected' : 'runner_undeliverable';
        void this.undeliverable?.(request.runId, reason).catch((error: unknown) => {
          this.logger.error(
            `Could not mark run as failed (${error instanceof Error ? error.name : 'UnknownError'})`,
          );
        });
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

  /** Simula un runner que aceptó la corrida pero nunca la reportará (salida 2/3 del CLI). */
  async simulateUndeliverable(runId: string, reason: string): Promise<void> {
    await this.undeliverable?.(runId, reason);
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
