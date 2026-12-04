import { z } from 'zod';
import { GITHUB_API } from '../github/github-app.js';
import { GitHubError } from '../github/github.gateway.js';

/**
 * F4.6 · Prueba de propiedad de una instalación ("Request user authorization (OAuth) during
 * installation"). El `code` del callback se canjea por un token de usuario (user-to-server) que
 * solo sirve para listar las instalaciones de la App a las que ESE usuario tiene acceso. El token
 * nunca se guarda ni se registra, y se revoca apenas termina la verificación.
 */

export interface UserInstallation {
  id: number;
  accountLogin: string;
  accountType: 'Organization' | 'User';
}

export abstract class GitHubUserAuth {
  /** Canjea el código OAuth por un token de usuario (vive solo en memoria). */
  abstract exchangeCode(code: string): Promise<string>;
  /** Instalaciones de esta App accesibles para el usuario del token (acotado a 500). */
  abstract listUserInstallations(token: string): Promise<UserInstallation[]>;
  /** Revoca el token (mejor esfuerzo: un fallo no cambia el resultado). */
  abstract revokeToken(token: string): Promise<void>;
}

const OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PAGES = 5;

const tokenResponseSchema = z.object({
  access_token: z.string().min(10).max(500),
  token_type: z.string().max(20).optional(),
});
const installationsSchema = z.object({
  total_count: z.number().int().nonnegative(),
  installations: z
    .array(
      z.object({
        id: z.number().int().positive(),
        account: z
          .object({
            login: z.string().min(1).max(39),
            type: z.string().max(20),
          })
          .nullable(),
      }),
    )
    .max(100),
});

export interface HttpGitHubUserAuthConfig {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}

/** Cliente real: URLs fijas de GitHub (anti-SSRF), sin seguir redirecciones. */
export class HttpGitHubUserAuth extends GitHubUserAuth {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly config: HttpGitHubUserAuthConfig) {
    super();
    this.fetchFn = config.fetch ?? fetch;
  }

  async exchangeCode(code: string): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchFn(OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'user-agent': 'hiremind-api',
        },
        body: JSON.stringify({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          code,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new GitHubError('request_failed', true);
    }
    if (!res.ok) throw new GitHubError(`status_${String(res.status)}`, res.status >= 500);
    // GitHub responde 200 con { error } si el código no sirve: el esquema lo rechaza.
    const parsed = tokenResponseSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('oauth_code_rejected', false);
    return parsed.data.access_token;
  }

  async listUserInstallations(token: string): Promise<UserInstallation[]> {
    const out: UserInstallation[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let res: Response;
      try {
        res = await this.fetchFn(
          `${GITHUB_API}/user/installations?per_page=100&page=${String(page)}`,
          {
            method: 'GET',
            headers: {
              accept: 'application/vnd.github+json',
              authorization: `Bearer ${token}`,
              'user-agent': 'hiremind-api',
              'x-github-api-version': '2022-11-28',
            },
            redirect: 'error',
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          },
        );
      } catch {
        throw new GitHubError('request_failed', true);
      }
      if (!res.ok) throw new GitHubError(`status_${String(res.status)}`, res.status >= 500);
      const parsed = installationsSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) throw new GitHubError('installations_response_invalid', false);
      for (const i of parsed.data.installations) {
        if (i.account === null) continue;
        out.push({
          id: i.id,
          accountLogin: i.account.login,
          accountType: i.account.type === 'Organization' ? 'Organization' : 'User',
        });
      }
      if (page * 100 >= parsed.data.total_count) break;
    }
    return out;
  }

  async revokeToken(token: string): Promise<void> {
    const basic = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString(
      'base64',
    );
    try {
      await this.fetchFn(
        `${GITHUB_API}/applications/${encodeURIComponent(this.config.clientId)}/token`,
        {
          method: 'DELETE',
          headers: {
            accept: 'application/vnd.github+json',
            authorization: `Basic ${basic}`,
            'content-type': 'application/json',
            'user-agent': 'hiremind-api',
            'x-github-api-version': '2022-11-28',
          },
          body: JSON.stringify({ access_token: token }),
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch {
      // Mejor esfuerzo: el token de usuario igual vence (8 h) y nunca salió de este proceso.
    }
  }
}

/** Doble para tests y desarrollo sin App: `code` -> instalaciones visibles para ese usuario. */
export class FakeGitHubUserAuth extends GitHubUserAuth {
  /** Código OAuth válido -> instalaciones del usuario que lo autorizó. */
  readonly codes = new Map<string, UserInstallation[]>();
  readonly revoked: string[] = [];
  private seq = 0;
  private readonly tokens = new Map<string, UserInstallation[]>();

  exchangeCode(code: string): Promise<string> {
    const installations = this.codes.get(code);
    if (installations === undefined) {
      return Promise.reject(new GitHubError('oauth_code_rejected', false));
    }
    // Un código sirve una sola vez, como en GitHub.
    this.codes.delete(code);
    this.seq += 1;
    const token = `ghu_fake_${String(this.seq)}_${'x'.repeat(10)}`;
    this.tokens.set(token, installations);
    return Promise.resolve(token);
  }

  listUserInstallations(token: string): Promise<UserInstallation[]> {
    const found = this.tokens.get(token);
    if (found === undefined) return Promise.reject(new GitHubError('status_401', false));
    return Promise.resolve(found.map((i) => ({ ...i })));
  }

  revokeToken(token: string): Promise<void> {
    this.tokens.delete(token);
    this.revoked.push(token);
    return Promise.resolve();
  }
}
