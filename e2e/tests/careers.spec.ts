import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { apiClient } from '../security/support.js';
import { URLS } from '../support/env.js';
import {
  apiCall,
  careersLinkFor,
  cspViolations,
  minimalPdf,
  msg,
  muteTours,
  PASSWORD,
  seriousViolations,
  uniqueEmail,
  watchProblems,
} from '../support/helpers.js';

/**
 * Página pública de empleos de punta a punta, en el stack compilado (web en modo producción, con
 * la CSP estricta): la empresa publica una vacante, alguien aplica sin cuenta, confirma su correo
 * y la aplicación aparece en la bandeja. axe en todas las pantallas, en ambos temas.
 *
 * CAREERS_SHOTS=<carpeta> guarda capturas (oscuro/claro, 1440 y 375) para revisar el diseño.
 */
const t = (key: string, values?: Record<string, string>) => msg('es', key, values);
const SHOTS = process.env.CAREERS_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

interface Session {
  organization: { id: string; name: string; slug: string };
}

/**
 * Alta de empresa directo en la API con una IP simulada propia (el límite de altas por IP es
 * compartido por todo el stack E2E) y las cookies de sesión pasan al navegador: las cookies de
 * localhost no dependen del puerto, así que valen también en la web.
 */
async function registerIsolated(
  context: BrowserContext,
  input: { organizationName: string; name: string; email: string },
): Promise<Session> {
  const api = await apiClient();
  const res = await api.post('/v1/auth/register', {
    data: { ...input, password: PASSWORD, locale: 'es' },
  });
  expect(res.status(), await res.text()).toBe(201);
  const session = (await res.json()) as Session;
  await context.addCookies((await api.storageState()).cookies);
  await api.dispose();
  return session;
}

interface Persona {
  id: string;
  role: 'BEHAVIORAL' | 'DEFENSE';
  language: 'es' | 'en';
}

/** Vacante abierta por la API (vía el proxy de la web, con la sesión del navegador). */
async function createOpenJob(
  request: APIRequestContext,
  orgId: string,
  input: { title: string; category?: string; level?: string; stack?: string[] },
): Promise<string> {
  const personas = await request.get(`/api/v1/orgs/${orgId}/personas`);
  const { items } = (await personas.json()) as { items: Persona[] };
  const pick = (role: Persona['role']) =>
    items.find((p) => p.role === role && p.language === 'es')?.id ?? '';
  const category = input.category ?? 'ENGINEERING';
  const res = await apiCall(request, 'post', `/v1/orgs/${orgId}/jobs`, {
    title: input.title,
    description:
      'Diseñarás y operarás la API de pagos con NestJS y PostgreSQL.\n\nTrabajarás con producto para lanzar mejoras cada semana, con revisiones de código cuidadosas y observabilidad desde el primer día.',
    level: input.level ?? 'MID',
    stack: input.stack ?? ['TypeScript', 'NestJS', 'PostgreSQL'],
    language: 'es',
    category,
    template: category === 'PRODUCT' ? 'PRODUCT' : 'API',
    behavioralPersonaId: pick('BEHAVIORAL'),
    defensePersonaId: pick('DEFENSE'),
    status: 'OPEN',
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

test.describe('public careers page', () => {
  test('publish, apply without an account, confirm by email and review in the inbox', async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000);
    await muteTours(page.context());
    const orgName = `Northwind ${Date.now().toString(36)}`;
    const session = await registerIsolated(page.context(), {
      organizationName: orgName,
      name: 'Olga Owner',
      email: uniqueEmail('careers-owner'),
    });
    const orgId = session.organization.id;
    const slug = session.organization.slug;
    const title = 'Backend engineer, pagos';
    const jobId = await createOpenJob(page.request, orgId, { title });
    // Más vacantes para que el manifiesto tenga grupos y filtros reales.
    const extra = [
      { title: 'Senior platform engineer', level: 'SENIOR', stack: ['Go', 'Kubernetes'] },
      {
        title: 'Product manager, onboarding',
        category: 'PRODUCT',
        level: 'MID',
        stack: ['Discovery', 'Analytics'],
      },
    ];
    for (const input of extra) {
      const id = await createOpenJob(page.request, orgId, input);
      const pub = await apiCall(page.request, 'post', `/v1/orgs/${orgId}/jobs/${id}/publish`, {
        published: true,
      });
      expect(pub.status()).toBe(200);
    }

    // La empresa publica desde la ficha de la vacante.
    await page.goto(`/app/jobs/${jobId}`);
    const toggle = page.getByRole('switch', { name: t('jobDetail.publish.toggle') });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('button', { name: t('jobDetail.publish.copy') })).toBeVisible();

    // Visitante anónimo.
    const visitor = await browser.newContext({
      locale: 'es-ES',
      viewport: { width: 1440, height: 900 },
    });
    const v = await visitor.newPage();
    const problems = await watchProblems(v);
    await v.goto(`/careers/${slug}`);
    await expect(v.getByRole('heading', { level: 1, name: orgName })).toBeVisible();
    await expect(v.getByRole('link', { name: new RegExp(title) })).toBeVisible();
    expect(await seriousViolations(v), 'careers page').toEqual([]);
    await shot(v, 'company-dark-1440');

    // Barra fija: 56 px arriba y sigue ahí al desplazarse (no en el insertable).
    const masthead = v.locator('[data-careers-masthead]');
    expect((await masthead.boundingBox())?.height).toBe(56);
    await v.mouse.wheel(0, 1600);
    await expect(masthead).toHaveAttribute('data-scrolled', '');
    expect((await masthead.boundingBox())?.y).toBe(0);
    // Con un modal abierto (paleta Cmd+K) la página no se desplaza y la barra sigue arriba: el
    // bloqueo de scroll va solo en <html> (en <body> la barra se pegaba a body y saltaba).
    await expect(async () => {
      await v.keyboard.press('Control+k');
      await expect(v.getByRole('dialog', { name: t('careers.palette.label') })).toBeVisible({
        timeout: 1_000,
      });
    }).toPass();
    expect((await masthead.boundingBox())?.y).toBe(0);
    await v.keyboard.press('Escape');
    await expect(v.getByRole('dialog', { name: t('careers.palette.label') })).toHaveCount(0);
    await v.evaluate(() => {
      window.scrollTo(0, 0);
    });

    // Filtros en el cliente, sincronizados con la URL: desde lg el área va en pestañas.
    const product = v
      .getByRole('group', { name: t('careers.manifest.facetCategory') })
      .getByRole('button', { name: new RegExp(`^${t('careers.categories.PRODUCT')}`) });
    await product.click();
    await expect(product).toHaveAttribute('aria-pressed', 'true');
    await expect(v).toHaveURL(/category=PRODUCT/);
    await expect(v.getByRole('link', { name: new RegExp(title) })).toHaveCount(0);
    await v.keyboard.press('Escape');
    // La ficha del filtro activo y "Limpiar filtros" devuelven la lista completa (el mismo verbo
    // está en la barra y, si no hay resultados, en el estado vacío: se usa el de la barra).
    await expect(v.getByRole('list', { name: t('careers.manifest.activeFilters') })).toBeVisible();
    await v
      .getByRole('button', { name: t('careers.manifest.clearAll') })
      .first()
      .click();
    await expect(v).toHaveURL(new RegExp(`/careers/${slug}$`));

    await v.getByRole('link', { name: new RegExp(title) }).click();
    await v.waitForURL(`**/careers/${slug}/${jobId}`);
    await expect(v.getByRole('heading', { level: 1, name: title })).toBeVisible();
    // Sin datos estructurados de terceros en la ficha.
    await expect(v.locator('script[type="application/ld+json"]')).toHaveCount(0);
    expect(await seriousViolations(v), 'job detail').toEqual([]);
    await shot(v, 'job-dark-1440');

    // Validación en línea.
    await v.getByRole('button', { name: t('careers.apply.submit') }).click();
    await expect(v.getByText(t('careers.apply.errors.name'))).toBeVisible();
    expect(await seriousViolations(v), 'form errors').toEqual([]);
    await shot(v, 'form-errors-dark-1440');

    const applicant = uniqueEmail('careers-applicant');
    await v.getByLabel(t('careers.apply.name')).fill('Ana Aspirante');
    await v.getByLabel(t('careers.apply.email'), { exact: true }).fill(applicant);
    await v.getByLabel(t('careers.apply.cv')).setInputFiles({
      name: 'ana-cv.pdf',
      mimeType: 'application/pdf',
      buffer: minimalPdf('Ana Aspirante — TypeScript, NestJS'),
    });
    await v.getByLabel(t('careers.apply.links')).fill('https://github.com/ana-aspirante');
    // La casilla es sr-only con una marca dibujada: se marca con un clic en su etiqueta.
    await v.locator('label', { hasText: t('careers.apply.consent', { org: orgName }) }).click();
    await expect(v.getByLabel(t('careers.apply.consent', { org: orgName }))).toBeChecked();
    await shot(v, 'form-filled-dark-1440');
    await v.getByRole('button', { name: t('careers.apply.submit') }).click();
    await expect(v.getByRole('heading', { name: t('careers.apply.sentTitle') })).toBeVisible();
    expect(await seriousViolations(v), 'sent').toEqual([]);
    await shot(v, 'form-sent-dark-1440');

    // Sin confirmar, la empresa no la ve.
    const before = await page.request.get(`/api/v1/orgs/${orgId}/applications`);
    expect(((await before.json()) as { items: unknown[] }).items).toHaveLength(0);

    const link = await careersLinkFor(v.request, applicant, 'confirm');
    await v.goto(link);
    const confirm = v.getByRole('button', { name: t('careers.confirm.cta') });
    await expect(confirm).toBeVisible();
    // El token sale de la barra al leerlo.
    expect(new URL(v.url()).hash).toBe('');
    await confirm.click();
    await expect(v.getByRole('heading', { name: t('careers.confirm.doneTitle') })).toBeVisible();
    expect(await seriousViolations(v), 'confirmed').toEqual([]);
    await shot(v, 'confirmed-dark-1440');
    expect(problems.console, 'console errors').toEqual([]);
    // Reusar el link (carga nueva de la página, no solo un cambio de fragmento): inválido.
    await v.goto('about:blank');
    await v.goto(link);
    await v.getByRole('button', { name: t('careers.confirm.cta') }).click();
    await expect(v.getByRole('heading', { name: t('careers.link.invalidTitle') })).toBeVisible();

    // Tema claro.
    await visitor.addCookies([{ name: 'hm_theme', value: 'light', url: URLS.web }]);
    await v.goto(`/careers/${slug}`);
    await expect(v.getByRole('heading', { level: 1, name: orgName })).toBeVisible();
    expect(await seriousViolations(v), 'careers page light').toEqual([]);
    await shot(v, 'company-light-1440');
    await v.goto(`/careers/${slug}/${jobId}`);
    expect(await seriousViolations(v), 'job detail light').toEqual([]);
    await shot(v, 'job-light-1440');

    // Móvil.
    await v.setViewportSize({ width: 375, height: 812 });
    await shot(v, 'job-light-375');
    await v.goto(`/careers/${slug}`);
    expect(await seriousViolations(v), 'careers page light mobile').toEqual([]);
    await shot(v, 'company-light-375');
    await visitor.addCookies([{ name: 'hm_theme', value: 'dark', url: URLS.web }]);
    await v.goto(`/careers/${slug}`);
    await shot(v, 'company-dark-375');
    // Filtros sin desbordes en 320–375 px: cada opción de nivel cabe en su celda, los chips de
    // categoría no se salen de la pantalla y no hay scroll horizontal.
    for (const width of [1440, 375, 320]) {
      await v.setViewportSize({ width, height: 812 });
      const overflow = await v.evaluate(() => ({
        clipped: [...document.querySelectorAll('fieldset label')]
          .filter((label) => label.scrollWidth > label.clientWidth + 1)
          .map((label) => label.textContent),
        offscreen: [...document.querySelectorAll('[role="group"] button')]
          .filter((chip) => chip.getBoundingClientRect().right > window.innerWidth)
          .map((chip) => chip.textContent),
        page: document.documentElement.scrollWidth > window.innerWidth,
      }));
      expect(overflow, `filters at ${String(width)}px`).toEqual({
        clipped: [],
        offscreen: [],
        page: false,
      });
    }
    await v.setViewportSize({ width: 375, height: 812 });
    await v.goto(`/careers/${slug}/${jobId}`);
    await shot(v, 'job-dark-375');

    // Solo el 400 esperado del link reusado.
    expect(
      problems.console.filter((line) => !line.includes('status of 400')),
      'console errors',
    ).toEqual([]);
    expect(await cspViolations(v), 'CSP violations').toEqual([]);
    await visitor.close();

    // Bandeja de la empresa: aplicación confirmada, con insignia de nuevas.
    await page.goto('/app/applications');
    await expect(page.getByRole('heading', { name: 'Ana Aspirante' })).toBeVisible();
    // Insignia del menú: 1 nueva (texto para lectores: "1 aplicación nueva").
    await expect(page.getByText('1 aplicación nueva').first()).toBeAttached();
    expect(await seriousViolations(page), 'inbox').toEqual([]);
    await page.getByRole('button', { name: t('applications.markReviewed') }).click();
    await expect(page.getByRole('button', { name: t('applications.markReviewed') })).toHaveCount(0);
  });

  test('unknown org, unpublished job and malformed ids all answer the same 404', async ({
    page,
  }) => {
    const hiddenName = `Hidden ${Date.now().toString(36)}`;
    const session = await registerIsolated(page.context(), {
      organizationName: hiddenName,
      name: 'Hugo Hidden',
      email: uniqueEmail('careers-hidden'),
    });
    const jobId = await createOpenJob(page.request, session.organization.id, {
      title: 'Draft-only role',
    });
    const anon = await page.context().browser()?.newContext();
    const p = await anon?.newPage();
    if (!p) throw new Error('no page');
    for (const path of [
      `/careers/${session.organization.slug}/${jobId}`,
      `/careers/does-not-exist-zz/${jobId}`,
      `/careers/${session.organization.slug}/not-a-uuid`,
      '/careers/%3Cscript%3E',
    ]) {
      const res = await p.goto(path);
      expect(res?.status(), path).toBe(404);
      await expect(p.getByText('Draft-only role')).toHaveCount(0);
    }
    // La empresa existe pero sin vacantes publicadas: la página existe y está vacía.
    await p.goto(`/careers/${session.organization.slug}`);
    await expect(p.getByText(t('careers.index.emptyTitle', { org: hiddenName }))).toBeVisible();
    expect(await seriousViolations(p), 'empty careers page').toEqual([]);
    await shot(p, 'company-empty-dark-1440');
    await anon?.close();
  });
});
