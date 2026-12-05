import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { signBody } from '@hiremind/shared/node';
import { REPO_ROOT, TEST_SECRETS, URLS } from './env.js';

/** Correo único por prueba (dominio reservado .test: nunca sale a internet; Mailpit lo atrapa). */
export function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}@e2e.test`;
}

export const PASSWORD = 'correct horse battery staple 42';

// ---------------------------------------------------------------------------------------------
// i18n: los textos salen de los mismos catálogos de la web (si cambia una frase, el test la sigue).
// ---------------------------------------------------------------------------------------------

type Messages = Record<string, unknown>;
const catalogs: Record<'es' | 'en', Messages> = {
  es: JSON.parse(readFileSync(resolve(REPO_ROOT, 'apps/web/messages/es.json'), 'utf8')) as Messages,
  en: JSON.parse(readFileSync(resolve(REPO_ROOT, 'apps/web/messages/en.json'), 'utf8')) as Messages,
};

/** Texto de un catálogo; los `{placeholders}` se reemplazan con `values`. */
export function msg(locale: 'es' | 'en', key: string, values: Record<string, string> = {}): string {
  let node: unknown = catalogs[locale];
  for (const part of key.split('.')) {
    node = typeof node === 'object' && node !== null ? (node as Messages)[part] : undefined;
  }
  if (typeof node !== 'string') throw new Error(`missing message ${locale}:${key}`);
  return node.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? `{${name}}`);
}

// ---------------------------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------------------------

/**
 * Silencia los recorridos guiados de primera visita (marcan "visto" en localStorage): las journeys
 * que no prueban el tour no deben depender de cerrar su diálogo.
 */
export async function muteTours(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    // Se guarda el descriptor (no el método suelto) para llamarlo con su propio `this`.
    const original = Object.getOwnPropertyDescriptor(Storage.prototype, 'getItem')?.value as (
      this: Storage,
      key: string,
    ) => string | null;
    Storage.prototype.getItem = function getItem(this: Storage, key: string) {
      if (key.startsWith('hm.tour.v1:')) return 'skipped';
      return original.call(this, key);
    };
  });
}

export interface PageProblems {
  console: string[];
  csp: string[];
}

/**
 * Junta errores de consola, excepciones no capturadas y violaciones de CSP de la página
 * (el evento `securitypolicyviolation` se registra antes de que cargue cualquier script propio).
 */
export async function watchProblems(page: Page): Promise<PageProblems> {
  const problems: PageProblems = { console: [], csp: [] };
  await page.addInitScript(() => {
    const w = window as unknown as { __hmCsp: string[] };
    w.__hmCsp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      w.__hmCsp.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  page.on('console', (message) => {
    if (message.type() === 'error') problems.console.push(message.text());
  });
  page.on('pageerror', (error) => {
    problems.console.push(`pageerror: ${error.message}`);
  });
  return problems;
}

/** Violaciones de CSP vistas por la página actual. */
export async function cspViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __hmCsp?: string[] }).__hmCsp ?? []);
}

// ---------------------------------------------------------------------------------------------
// API a través del proxy de la web (mismas cookies de primera parte que el navegador)
// ---------------------------------------------------------------------------------------------

const ORIGIN = { origin: URLS.web };

export interface Session {
  user: { id: string; email: string; name: string };
  organization: { id: string; name: string; slug: string };
}

/** Registra una empresa nueva; las cookies de sesión quedan en el contexto del navegador. */
export async function registerOrg(
  request: APIRequestContext,
  input: { organizationName: string; name: string; email: string; locale?: 'es' | 'en' },
): Promise<Session> {
  const res = await request.post('/api/v1/auth/register', {
    headers: ORIGIN,
    data: { ...input, password: PASSWORD, locale: input.locale ?? 'es' },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as Session;
}

/** POST/PUT/PATCH a la API por el proxy de la web con el Origin propio (defensa CSRF). */
export async function apiCall(
  request: APIRequestContext,
  method: 'post' | 'put' | 'patch',
  path: string,
  data?: unknown,
) {
  return request[method](`/api${path}`, {
    headers: ORIGIN,
    ...(data === undefined ? {} : { data }),
  });
}

// ---------------------------------------------------------------------------------------------
// Correo (Mailpit) y archivos
// ---------------------------------------------------------------------------------------------

interface MailpitSummary {
  ID: string;
}

/** Espera un correo para `to` y devuelve la ruta `<prefix>/<token>` que contiene. */
async function linkInMail(
  request: APIRequestContext,
  to: string,
  prefix: '/i' | '/invite',
): Promise<string> {
  const pattern = new RegExp(`${prefix}/([A-Za-z0-9_-]{20,})`);
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const search = await request.get(`${URLS.mailpit}/api/v1/search`, {
          params: { query: `to:"${to}"` },
        });
        const { messages } = (await search.json()) as { messages: MailpitSummary[] };
        const first = messages[0];
        if (first === undefined) return null;
        const message = await request.get(`${URLS.mailpit}/api/v1/message/${first.ID}`);
        const { Text, HTML } = (await message.json()) as { Text: string; HTML: string };
        const match = pattern.exec(`${Text}\n${HTML}`);
        link = match ? `${prefix}/${match[1] ?? ''}` : undefined;
        return link ?? null;
      },
      { timeout: 20_000, message: `${prefix} link email for ${to}` },
    )
    .not.toBeNull();
  if (link === undefined) throw new Error(`${prefix} link not found`);
  return link;
}

/** Espera el correo del magic link para `to` y devuelve la ruta `/i/<token>`. */
export function magicLinkFor(request: APIRequestContext, to: string): Promise<string> {
  return linkInMail(request, to, '/i');
}

/** Espera el correo de invitación al equipo para `to` y devuelve la ruta `/invite/<token>`. */
export function inviteLinkFor(request: APIRequestContext, to: string): Promise<string> {
  return linkInMail(request, to, '/invite');
}

/**
 * Espera el correo de una aplicación de la página de empleos para `to` y devuelve el link de
 * confirmar o de borrar datos (`/careers/confirm#<token>`; el token va en el fragmento).
 */
export async function careersLinkFor(
  request: APIRequestContext,
  to: string,
  kind: 'confirm' | 'delete',
): Promise<string> {
  const pattern = new RegExp(`/careers/${kind}#([A-Za-z0-9_-]{32,})`);
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const search = await request.get(`${URLS.mailpit}/api/v1/search`, {
          params: { query: `to:"${to}"` },
        });
        const { messages } = (await search.json()) as { messages: MailpitSummary[] };
        const first = messages[0];
        if (first === undefined) return null;
        const message = await request.get(`${URLS.mailpit}/api/v1/message/${first.ID}`);
        const { Text, HTML } = (await message.json()) as { Text: string; HTML: string };
        const match = pattern.exec(`${Text}\n${HTML}`);
        link = match ? `/careers/${kind}#${match[1] ?? ''}` : undefined;
        return link ?? null;
      },
      { timeout: 20_000, message: `careers ${kind} email for ${to}` },
    )
    .not.toBeNull();
  if (link === undefined) throw new Error(`careers ${kind} link not found`);
  return link;
}

/** PDF mínimo válido (cabecera %PDF-): el servidor valida por magic bytes, no por extensión. */
export function minimalPdf(text = 'E2E candidate CV'): Buffer {
  const body = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${String(body.length)} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

// ---------------------------------------------------------------------------------------------
// Gateway de voz simulado (sin Gemini Live): mismo contrato interno firmado que apps/voice
// ---------------------------------------------------------------------------------------------

async function signedInternal(request: APIRequestContext, path: string, body: unknown) {
  const raw = JSON.stringify(body);
  return request.post(`${URLS.api}${path}`, {
    headers: {
      'content-type': 'application/json',
      'x-hm-signature': signBody(TEST_SECRETS.internal, raw),
    },
    data: raw,
  });
}

/**
 * Completa la ronda conductual como lo haría el gateway: el candidato pide su ticket (cookie de
 * candidato del navegador), el "gateway" lo canjea y cierra la sesión con una transcripción corta.
 * Así el E2E llega al reto sin micrófono ni proveedor de voz.
 */
export async function completeBehavioralRound(page: Page): Promise<void> {
  const ticketRes = await apiCall(page.request, 'post', '/v1/candidate/rounds/behavioral/ticket');
  expect(ticketRes.status(), await ticketRes.text()).toBe(200);
  const { ticket } = (await ticketRes.json()) as { ticket: string };

  const redeem = await signedInternal(page.request, '/internal/v1/voice/redeem', { ticket });
  expect(redeem.status(), await redeem.text()).toBe(200);
  const { voiceSessionId } = (await redeem.json()) as { voiceSessionId: string };

  const complete = await signedInternal(
    page.request,
    `/internal/v1/voice/sessions/${voiceSessionId}/complete`,
    {
      endReason: 'candidate_finished',
      durationMs: 95_000,
      provider: 'gemini-live',
      model: 'e2e-fake-gateway',
      latency: { p50Ms: 640, p95Ms: 980, samples: 4 },
      segments: [
        {
          speaker: 'interviewer',
          text: 'Cuéntame de un proyecto difícil.',
          startMs: 0,
          endMs: 4000,
        },
        {
          speaker: 'candidate',
          text: 'Lideré la migración de pagos: medí el problema, propuse un plan y lo entregamos a tiempo.',
          startMs: 4500,
          endMs: 30_000,
        },
      ],
      recording: null,
    },
  );
  expect(complete.status(), await complete.text()).toBe(202);
}

/**
 * Completa la entrevista técnica (modo TECHNICAL_INTERVIEW) como lo haría el gateway: ticket con la
 * cookie del candidato, canje firmado y cierre con una transcripción corta. La evaluación corre en
 * modo fixture (TECHNICAL_AI_SOURCE=fixture): nunca llama a una IA real.
 */
export async function completeTechnicalRound(page: Page): Promise<void> {
  const ticketRes = await apiCall(page.request, 'post', '/v1/candidate/rounds/technical/ticket');
  expect(ticketRes.status(), await ticketRes.text()).toBe(200);
  const { ticket } = (await ticketRes.json()) as { ticket: string };

  const redeem = await signedInternal(page.request, '/internal/v1/voice/redeem', { ticket });
  expect(redeem.status(), await redeem.text()).toBe(200);
  const { voiceSessionId } = (await redeem.json()) as { voiceSessionId: string };

  const complete = await signedInternal(
    page.request,
    `/internal/v1/voice/sessions/${voiceSessionId}/complete`,
    {
      endReason: 'completed',
      durationMs: 300_000,
      provider: 'gemini-live',
      model: 'e2e-fake-gateway',
      latency: { p50Ms: 620, p95Ms: 950, samples: 6 },
      segments: [
        {
          speaker: 'interviewer',
          text: '¿Cómo garantizarías que un pago no se cobre dos veces?',
          startMs: 0,
          endMs: 5000,
        },
        {
          speaker: 'candidate',
          text: 'Usaría una clave de idempotencia por solicitud y una restricción única en la base.',
          startMs: 6000,
          endMs: 30_000,
        },
      ],
      recording: null,
    },
  );
  expect(complete.status(), await complete.text()).toBe(202);
}

/** Captura opcional para revisión visual: solo con E2E_SCREENSHOT_DIR definido (nunca en el CI). */
export async function snapshot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR;
  if (!dir) return;
  await page.screenshot({ path: resolve(dir, `${name}.png`), fullPage: true });
}

/** Violaciones WCAG 2.1 A/AA serias o críticas de la página (axe-core). */
export async function seriousViolations(page: Page): Promise<string[]> {
  await page.waitForLoadState('networkidle');
  // Las entradas animadas (terminal que se "imprime") se miden en su estado final: se esperan las
  // animaciones finitas; las infinitas (cursor que parpadea) no cambian el contraste. Solo las del
  // reloj del documento: las ligadas al scroll (animation-timeline: view()) nunca "terminan" si no
  // se recorre la página y esperarlas colgaría la prueba.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (a) => a.timeline === document.timeline && a.effect?.getTiming().iterations !== Infinity,
        )
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${v.id} (${v.impact ?? ''}): ${v.help} → ${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} ${n.html.slice(0, 160)}`)
          .join(' | ')}`,
    );
}
