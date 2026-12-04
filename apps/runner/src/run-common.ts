import { type RunnerRequest, type RunnerResult } from '@hiremind/shared';
import { decryptHiddenTests } from '@hiremind/shared/node';
import type { Docker } from './docker.js';
import { downloadCapped } from './download.js';
import { writeFilesInside } from './fs-safe.js';
import { TestsUnreadableError } from './report.js';
import type { RunnerEnv } from './request.js';
import { DOWNLOAD_TIMEOUT_MS } from './workspace.js';

/**
 * Piezas comunes de las corridas del runner: plantillas curadas (run.ts) y repos propios de
 * empresa (org-run.ts, F4.6). Movidas aquí sin cambios de comportamiento.
 */

export type ErrorCode = NonNullable<RunnerResult['errorCode']>;

export class RunFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Margen final para limpiar y entregar el callback: ninguna variante empieza dentro de él. */
export const VARIANT_RESERVE_MS = 30_000;
export const AUDIT_TIMEOUT_MS = 90_000;
export const HIDDEN_TESTS_MAX_BYTES = 1024 * 1024;
export const LOG_MAX_CHARS = 64 * 1024;

export class LogSink {
  private text = '';
  section(name: string): void {
    this.append(`\n== ${name} ==\n`);
  }
  append(chunk: string): void {
    if (!chunk) return;
    this.text += chunk.endsWith('\n') ? chunk : `${chunk}\n`;
    if (this.text.length > LOG_MAX_CHARS) this.text = this.text.slice(-LOG_MAX_CHARS);
  }
  toString(): string {
    return this.text;
  }
}

export function hostUser(): string {
  // En Linux (Actions) npm ci escribe node_modules con el usuario del host, así se puede borrar.
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  return uid === undefined || gid === undefined ? '1000:1000' : `${uid}:${gid}`;
}

export async function loadHiddenTests(
  req: RunnerRequest,
  env: RunnerEnv,
  hidden: string,
  signal: AbortSignal,
  checkAborted: () => void,
  log: LogSink,
): Promise<void> {
  let blob: Buffer;
  try {
    blob = await downloadCapped(req.hiddenTestsUrl, {
      maxBytes: HIDDEN_TESTS_MAX_BYTES,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      signal,
    });
  } catch (err) {
    checkAborted();
    throw new RunFailure('internal', `hidden tests: ${(err as Error).message}`);
  }
  try {
    const files = decryptHiddenTests(blob.toString('utf8'), env.HIDDEN_TESTS_KEY, req.challengeId);
    // La IA puede nombrarlos `hidden-tests/x.test.ts` o `x.test.ts` (o `.spec.ts`): ambos van a la raíz.
    const normalized = files.map((f) => ({
      path: f.path.replace(/^(hidden-tests|reference-tests)\//, ''),
      content: f.content,
    }));
    await writeFilesInside(hidden, normalized);
    log.append(`hidden tests: ${normalized.length} file(s)`);
  } catch {
    throw new RunFailure('tests_unreadable', 'hidden tests: cannot decrypt or decode');
  }
}

export function errorCodeOf(err: unknown): ErrorCode {
  if (err instanceof RunFailure) return err.code;
  if (err instanceof TestsUnreadableError) return 'tests_unreadable';
  return 'internal';
}

export async function appendAppLogs(
  docker: Pick<Docker, 'exec'>,
  name: string,
  log: LogSink,
): Promise<void> {
  const logs = await docker.exec(['logs', '--tail', '200', name], 15_000, 64 * 1024);
  log.section('app logs');
  log.append(logs.stdout + logs.stderr);
}
