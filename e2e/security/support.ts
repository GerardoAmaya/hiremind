import { createHmac, randomInt } from 'node:crypto';
import { expect, request as playwrightRequest, type APIRequestContext } from '@playwright/test';
import { TEST_SECRETS, URLS } from '../support/env.js';
import { PASSWORD, uniqueEmail } from '../support/helpers.js';

/**
 * Utilidades de la batería de seguridad: clientes HTTP directos contra la API con una IP propia
 * por prueba (cabeceras del proxy de borde con el secreto de prueba), así los rate limits de una
 * prueba no contaminan a otra y nadie depende del orden de ejecución.
 */

/** IP privada aleatoria (10.x.y.z) para aislar los rate limits por prueba. */
export function uniqueIp(): string {
  return `10.${String(randomInt(0, 255))}.${String(randomInt(0, 255))}.${String(randomInt(1, 254))}`;
}

export interface ClientOptions {
  ip?: string;
  /** Origin de la petición; null = sin cabecera Origin. Por defecto, el de la web. */
  origin?: string | null;
  baseURL?: string;
  headers?: Record<string, string>;
}

/** Cliente con su propio jar de cookies, IP simulada y el Origin propio (defensa CSRF). */
export async function apiClient(options: ClientOptions = {}): Promise<APIRequestContext> {
  const headers: Record<string, string> = {
    'x-hm-edge': TEST_SECRETS.edge,
    'x-hm-client-ip': options.ip ?? uniqueIp(),
    ...(options.origin === null ? {} : { origin: options.origin ?? URLS.web }),
    ...options.headers,
  };
  return playwrightRequest.newContext({
    baseURL: options.baseURL ?? URLS.api,
    extraHTTPHeaders: headers,
  });
}

export interface Org {
  client: APIRequestContext;
  orgId: string;
  userId: string;
  slug: string;
  email: string;
  /** Valor crudo de la cookie de refresh (su path es /api/v1/auth: se manda a mano). */
  refreshToken: string;
}

/** Valor de una cookie en las cabeceras Set-Cookie de la respuesta. */
export function cookieFrom(setCookies: string[], name: string): string {
  for (const header of setCookies) {
    const match = new RegExp(`(?:^|\\n)${name}=([^;]*)`).exec(header);
    if (match?.[1]) return match[1];
  }
  throw new Error(`cookie ${name} not set`);
}

export function setCookieHeaders(headers: { name: string; value: string }[]): string[] {
  return headers.filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value);
}

/** Registra una empresa nueva directamente en la API (IP propia: sin topar el límite de alta). */
export async function registerOrg(label: string): Promise<Org> {
  const client = await apiClient();
  const email = uniqueEmail(label);
  const res = await client.post('/v1/auth/register', {
    data: {
      email,
      password: PASSWORD,
      name: `Sec ${label}`,
      organizationName: `Sec ${label} ${Date.now().toString(36)}`,
      locale: 'es',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()) as {
    user: { id: string };
    organization: { id: string; slug: string };
  };
  return {
    client,
    orgId: body.organization.id,
    userId: body.user.id,
    slug: body.organization.slug,
    email,
    refreshToken: cookieFrom(setCookieHeaders(res.headersArray()), 'hm_rt'),
  };
}

interface Persona {
  id: string;
  role: 'BEHAVIORAL' | 'DEFENSE';
  language: 'es' | 'en';
}

/** Crea una vacante abierta de ingeniería (plantilla API) con las personas globales en español. */
export async function createJob(org: Org, title = 'Backend Engineer'): Promise<string> {
  const personas = await org.client.get(`/v1/orgs/${org.orgId}/personas`);
  expect(personas.status()).toBe(200);
  const { items } = (await personas.json()) as { items: Persona[] };
  const pick = (role: Persona['role']) =>
    items.find((p) => p.role === role && p.language === 'es')?.id ?? '';
  const res = await org.client.post(`/v1/orgs/${org.orgId}/jobs`, {
    data: {
      title,
      description: 'Construir y operar la API de pagos con NestJS y PostgreSQL.',
      level: 'MID',
      stack: ['TypeScript', 'NestJS'],
      language: 'es',
      category: 'ENGINEERING',
      template: 'API',
      behavioralPersonaId: pick('BEHAVIORAL'),
      defensePersonaId: pick('DEFENSE'),
      status: 'OPEN',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/** Sube un candidato con un PDF mínimo (multipart, campo `cv`). */
export async function createCandidate(org: Org, pdf: Buffer, name = 'Ana Prueba') {
  return org.client.post(`/v1/orgs/${org.orgId}/candidates`, {
    multipart: {
      name,
      email: uniqueEmail('sec-candidate'),
      cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: pdf },
    },
  });
}

// ---------------------------------------------------------------------------------------------
// JWT HS256 hecho a mano (sin dependencias) para probar tokens vencidos, alterados o `alg: none`.
// ---------------------------------------------------------------------------------------------

const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

export function signJwt(
  payload: Record<string, unknown>,
  options: { secret?: string; alg?: 'HS256' | 'none' } = {},
): string {
  const alg = options.alg ?? 'HS256';
  const head = `${b64url(JSON.stringify({ alg, typ: 'JWT' }))}.${b64url(JSON.stringify(payload))}`;
  if (alg === 'none') return `${head}.`;
  const sig = createHmac('sha256', options.secret ?? TEST_SECRETS.jwt)
    .update(head)
    .digest();
  return `${head}.${b64url(sig)}`;
}

/** Claims de un access token como los emite la API (iss/aud/sub/org). */
export function accessClaims(org: Org, overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: org.userId,
    org: org.orgId,
    iss: 'hiremind-api',
    aud: 'hiremind',
    iat: now,
    exp: now + 600,
    ...overrides,
  };
}

/** El cuerpo de un error nunca trae stack traces, rutas de archivos ni detalles internos. */
export function expectNoLeak(text: string): void {
  expect(text).not.toMatch(/\bat \S+ \(|node_modules|\/src\/|\.ts:\d+|Error: |prisma|stack/i);
}
