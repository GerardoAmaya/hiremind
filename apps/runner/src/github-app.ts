import { createSign } from 'node:crypto';
import { githubRepoFullNameSchema } from '@hiremind/shared';
import { z } from 'zod';
import { DownloadError, downloadCapped, readBodyCapped } from './download.js';

/**
 * F4.6 · Acceso del runner a repos de cualquier instalación de la GitHub App.
 *
 * El runner firma un JWT de la App (RS256, 9 min) y lo canjea por un token de instalación
 * limitado a UN repo y a `contents: read`. Sirve tanto para la instalación de la organización de
 * retos como para la de una empresa (el id llega en la petición, nunca se fija aquí).
 * Ni el JWT, ni el token, ni la llave se registran: los errores solo llevan el código HTTP.
 */

export const GITHUB_API_BASE = 'https://api.github.com';
/** Único host al que puede redirigir la descarga del tarball. */
export const TARBALL_REDIRECT_HOST = 'codeload.github.com';
export const GITHUB_REQUEST_TIMEOUT_MS = 15_000;
export const TARBALL_TIMEOUT_MS = 60_000;

export class GithubAppError extends Error {
  constructor(reason: string) {
    super(`github_app: ${reason}`);
  }
}

export interface GithubAppCredentials {
  appId: string;
  privateKey: string;
}

export interface GithubHttpOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Solo tests: base de la API (por defecto https://api.github.com). */
  apiBase?: string;
}

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

/**
 * Las llaves pegadas como secreto a veces llegan con `\n` literales en vez de saltos de línea.
 */
export function normalizePrivateKey(pem: string): string {
  return pem.includes('\n') ? pem : pem.replace(/\\n/g, '\n');
}

/** JWT de la App: `iat` 60 s en el pasado (reloj desfasado) y vida de 9 min (máx. 10). */
export function createAppJwt(
  creds: GithubAppCredentials,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 9 * 60, iss: creds.appId }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const signature = signer.sign(normalizePrivateKey(creds.privateKey));
  return `${header}.${payload}.${base64url(signature)}`;
}

function signals(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const list = [AbortSignal.timeout(timeoutMs)];
  if (signal) list.push(signal);
  return AbortSignal.any(list);
}

const tokenResponseSchema = z.object({ token: z.string().min(20).max(255) });

/** Nombre del repo (`owner/name` -> `name`) validado con las reglas de GitHub. */
export function repoName(fullName: string): string {
  const parsed = githubRepoFullNameSchema.safeParse(fullName);
  if (!parsed.success) throw new GithubAppError('invalid_repo');
  return parsed.data.slice(parsed.data.indexOf('/') + 1);
}

/**
 * Token de instalación de solo lectura de contenido, limitado a `repoFullName`. Si la instalación
 * no ve ese repo, GitHub responde 422/404 y aquí queda `token_status_<n>`.
 */
export async function mintInstallationToken(
  creds: GithubAppCredentials,
  installationId: number,
  repoFullName: string,
  options: GithubHttpOptions = {},
): Promise<string> {
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    throw new GithubAppError('invalid_installation');
  }
  const name = repoName(repoFullName);
  const doFetch = options.fetchImpl ?? fetch;
  const url = `${options.apiBase ?? GITHUB_API_BASE}/app/installations/${String(installationId)}/access_tokens`;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: signals(GITHUB_REQUEST_TIMEOUT_MS, options.signal),
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${createAppJwt(creds)}`,
        'content-type': 'application/json',
        'user-agent': 'hiremind-runner',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify({ repositories: [name], permissions: { contents: 'read' } }),
    });
  } catch (err) {
    if (err instanceof GithubAppError) throw err;
    throw new GithubAppError('token_network');
  }
  if (res.status !== 201) throw new GithubAppError(`token_status_${String(res.status)}`);
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new GithubAppError('token_response');
  }
  const parsed = tokenResponseSchema.safeParse(json);
  if (!parsed.success) throw new GithubAppError('token_response');
  return parsed.data.token;
}

/**
 * Tarball del repo en un commit exacto. La API responde 302 a codeload.github.com con una URL
 * firmada de un solo uso: se sigue a mano y solo hacia ese host (https), sin la cabecera de
 * autorización. Tope de tamaño en ambas ramas (la API también puede servirlo directo).
 */
export async function downloadRepoTarball(
  token: string,
  repoFullName: string,
  sha: string,
  maxBytes: number,
  options: GithubHttpOptions = {},
): Promise<Buffer> {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new GithubAppError('invalid_sha');
  repoName(repoFullName);
  const doFetch = options.fetchImpl ?? fetch;
  const url = `${options.apiBase ?? GITHUB_API_BASE}/repos/${repoFullName}/tarball/${sha}`;
  let res: Response;
  try {
    res = await doFetch(url, {
      redirect: 'manual',
      signal: signals(TARBALL_TIMEOUT_MS, options.signal),
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'user-agent': 'hiremind-runner',
        'x-github-api-version': '2022-11-28',
      },
    });
  } catch {
    throw new GithubAppError('tarball_network');
  }
  try {
    if (res.status === 200) return await readBodyCapped(res, maxBytes);
    if (![301, 302, 303, 307, 308].includes(res.status)) {
      throw new GithubAppError(`tarball_status_${String(res.status)}`);
    }
    const location = res.headers.get('location');
    let target: URL;
    try {
      target = new URL(location ?? '');
    } catch {
      throw new GithubAppError('tarball_redirect');
    }
    if (target.protocol !== 'https:' || target.hostname !== TARBALL_REDIRECT_HOST) {
      throw new GithubAppError('tarball_redirect');
    }
    return await downloadCapped(target.toString(), {
      maxBytes,
      timeoutMs: TARBALL_TIMEOUT_MS,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
  } catch (err) {
    if (err instanceof GithubAppError) throw err;
    if (err instanceof DownloadError) throw new GithubAppError(`tarball_${err.message}`);
    throw new GithubAppError('tarball_failed');
  }
}
