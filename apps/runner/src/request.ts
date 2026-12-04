import { runnerRequestSchema, type RunnerRequest } from '@hiremind/shared';
import { z } from 'zod';

/**
 * Entrada del runner: la petición (stdin o base64url) y el entorno. Nada de esto se imprime:
 * los errores son códigos genéricos, sin eco del contenido.
 */

/** Tope de la petición: es un JSON pequeño (ids, URLs firmadas). */
export const REQUEST_MAX_BYTES = 16 * 1024;

export class InvalidRequestError extends Error {
  constructor(reason: string) {
    super(`invalid_request: ${reason}`);
  }
}

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export function decodeRequestB64(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > Math.ceil((REQUEST_MAX_BYTES * 4) / 3) + 4) {
    throw new InvalidRequestError('size');
  }
  if (!BASE64URL.test(trimmed)) throw new InvalidRequestError('encoding');
  return Buffer.from(trimmed, 'base64url').toString('utf8');
}

/**
 * Valida la petición con el contrato compartido y, salvo en local, exige https en todas las URLs.
 */
export function parseRequest(raw: string, allowInsecureHttp = false): RunnerRequest {
  if (Buffer.byteLength(raw) > REQUEST_MAX_BYTES) throw new InvalidRequestError('size');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new InvalidRequestError('json');
  }
  // strict: un campo desconocido es un error (lista blanca), no algo que se ignora en silencio.
  const parsed = runnerRequestSchema.strict().safeParse(json);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))];
    throw new InvalidRequestError(`schema (${fields.join(', ')})`);
  }
  const req = parsed.data;
  const urls = [req.hiddenTestsUrl, req.callbackUrl];
  if (req.workspace.kind === 'bundle') urls.push(req.workspace.url);
  if (req.referenceAppUrl) urls.push(req.referenceAppUrl);
  for (const u of urls) {
    const protocol = new URL(u).protocol;
    if (protocol !== 'https:' && !(allowInsecureHttp && protocol === 'http:')) {
      throw new InvalidRequestError('url_protocol');
    }
  }
  return req;
}

export const runnerEnvSchema = z.object({
  /** 32 bytes en base64 (AES-256-GCM). */
  HIDDEN_TESTS_KEY: z.string().min(40),
  RUNNER_SHARED_SECRET: z.string().min(32),
  /** Token de instalación de la GitHub App; solo hace falta para workspaces `repo`. */
  GITHUB_TOKEN: z.string().min(1).optional(),
  /**
   * F4.6: id y llave privada (PEM) de la GitHub App. Con ellas el runner emite tokens de
   * instalación de solo lectura para el id que traiga la petición (repos de empresa y repos de
   * candidatos en la organización de la empresa). Nunca se registran ni llegan a los contenedores.
   */
  GITHUB_APP_ID: z
    .string()
    .regex(/^\d{1,12}$/)
    .optional(),
  GITHUB_APP_PRIVATE_KEY: z
    .string()
    .min(64)
    .max(16 * 1024)
    .optional(),
  /** Solo local/tests: permite URLs http (el servidor de pruebas no tiene TLS). */
  RUNNER_ALLOW_INSECURE_HTTP: z.enum(['0', '1']).optional(),
  /** Binario de Docker (por defecto `docker` del PATH). */
  RUNNER_DOCKER_BIN: z.string().min(1).optional(),
});
export type RunnerEnv = z.infer<typeof runnerEnvSchema>;

export class InvalidEnvError extends Error {
  constructor(readonly variables: string[]) {
    super(`invalid_env: ${variables.join(', ')}`);
  }
}

export function parseEnv(env: NodeJS.ProcessEnv): RunnerEnv {
  const parsed = runnerEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new InvalidEnvError([...new Set(parsed.error.issues.map((i) => i.path.join('.')))]);
  }
  return parsed.data;
}

/**
 * Entorno para los procesos hijos (docker, git): sin los secretos del runner. Docker no reenvía
 * variables por sí solo, pero así ni un `-e NOMBRE` accidental puede filtrarlos.
 */
export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'HOME', 'TMPDIR', 'DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT']) {
    const value = env[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}
