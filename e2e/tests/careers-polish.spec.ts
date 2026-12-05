import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { deriveBrandTokens, type BrandTokens } from '@hiremind/shared';
import { apiClient } from '../security/support.js';
import { URLS } from '../support/env.js';
import { logoPng } from '../support/images.js';
import {
  apiCall,
  cspViolations,
  msg,
  muteTours,
  PASSWORD,
  seriousViolations,
  uniqueEmail,
  watchProblems,
} from '../support/helpers.js';

/**
 * Página de empleos, segunda vuelta: datos de la vacante (modalidad, ubicación, contrato, salario
 * y listas), marca de la empresa (logo saneado, sobre nosotros, sitio, tamaño, industria),
 * compartir, sitemap e imágenes OG. En el stack compilado con la CSP estricta y axe.
 *
 * CAREERS_SHOTS=<carpeta> guarda capturas (oscuro/claro, 1440 y 375) y las imágenes OG en PNG.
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

interface Persona {
  id: string;
  role: 'BEHAVIORAL' | 'DEFENSE';
  language: 'es' | 'en';
}

/** Vacante abierta y publicada, con los datos de publicación dados. */
async function createPostedJob(
  request: APIRequestContext,
  orgId: string,
  input: Record<string, unknown> & { title: string },
): Promise<string> {
  const personas = await request.get(`/api/v1/orgs/${orgId}/personas`);
  const { items } = (await personas.json()) as { items: Persona[] };
  const pick = (role: Persona['role']) =>
    items.find((p) => p.role === role && p.language === 'es')?.id ?? '';
  const res = await apiCall(request, 'post', `/v1/orgs/${orgId}/jobs`, {
    description:
      'Construirás la plataforma de pagos con NestJS y PostgreSQL junto a producto y diseño.\n\nNos importan las revisiones de código cuidadosas, la observabilidad y entregar cada semana.',
    level: 'MID',
    stack: ['TypeScript', 'NestJS', 'PostgreSQL'],
    language: 'es',
    category: 'ENGINEERING',
    template: 'API',
    behavioralPersonaId: pick('BEHAVIORAL'),
    defensePersonaId: pick('DEFENSE'),
    status: 'OPEN',
    ...input,
  });
  expect(res.status(), await res.text()).toBe(201);
  const id = ((await res.json()) as { id: string }).id;
  const pub = await apiCall(request, 'post', `/v1/orgs/${orgId}/jobs/${id}/publish`, {
    published: true,
  });
  expect(pub.status()).toBe(200);
  return id;
}

test.describe('careers polish', () => {
  test('branding, posting details, share, sitemap and OG images', async ({ page, browser }) => {
    test.setTimeout(180_000);
    await muteTours(page.context());
    const orgName = `Lumen Pagos ${Date.now().toString(36)}`;
    const api = await apiClient();
    const reg = await api.post('/v1/auth/register', {
      data: {
        organizationName: orgName,
        name: 'Olga Owner',
        email: uniqueEmail('polish-owner'),
        password: PASSWORD,
        locale: 'es',
      },
    });
    expect(reg.status(), await reg.text()).toBe(201);
    const session = (await reg.json()) as Session;
    await page.context().addCookies((await api.storageState()).cookies);
    await api.dispose();
    const orgId = session.organization.id;
    const slug = session.organization.slug;

    // --- Marca de la empresa desde Ajustes (OWNER) -------------------------------------------
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/app/settings/careers');
    await expect(
      page.getByRole('heading', { level: 1, name: t('careersBranding.title') }),
    ).toBeVisible();
    // Un SVG nunca se acepta (ni siquiera llega a la API).
    await page.getByLabel(t('careersBranding.logoUpload')).setInputFiles({
      name: 'logo.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      ),
    });
    await expect(page.getByText(t('careersBranding.logoType'))).toBeVisible();
    await page.getByLabel(t('careersBranding.logoUpload')).setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: logoPng(),
    });
    await expect(page.getByText(t('careersBranding.logoUploaded'))).toBeVisible();
    await expect(page.getByRole('button', { name: t('careersBranding.logoRemove') })).toBeVisible();

    await page
      .getByLabel(t('careersBranding.about'))
      .fill(
        'Lumen Pagos procesa pagos para comercios de Centroamérica. Somos un equipo pequeño, remoto y obsesionado con la confiabilidad.',
      );
    await page.getByLabel(t('careersBranding.website')).fill('http://lumen.example');
    await page.getByLabel(t('careersBranding.size')).selectOption('SIZE_11_50');
    await page.getByLabel(t('careersBranding.industry')).fill('Fintech');
    await page.getByRole('button', { name: t('careersBranding.save') }).click();
    await expect(page.getByText(t('careersBranding.websiteInvalid'))).toBeVisible();
    await page.getByLabel(t('careersBranding.website')).fill('https://lumen.example');
    await page.getByRole('button', { name: t('careersBranding.save') }).click();
    await expect(page.getByText(t('careersBranding.saved'))).toBeVisible();
    expect(await seriousViolations(page), 'branding settings').toEqual([]);
    await shot(page, 'branding-settings-dark-1440');

    // El logo se sirve por el proxy de mismo origen, sin los metadatos del archivo original.
    const logo = await page.request.get(`/api/v1/careers/${slug}/logo`);
    expect(logo.status()).toBe(200);
    expect(logo.headers()['content-type']).toBe('image/png');
    expect(logo.headers()['x-content-type-options']).toBe('nosniff');
    expect((await logo.body()).includes(Buffer.from('Secret Person'))).toBe(false);

    // --- Vacantes con datos de publicación ---------------------------------------------------
    const remoteTitle = 'Backend engineer, pagos';
    const remoteId = await createPostedJob(page.request, orgId, {
      title: remoteTitle,
      workplaceType: 'REMOTE',
      employmentType: 'FULL_TIME',
      location: { country: 'SV', city: null },
      salary: { min: 1800, max: 2600, currency: 'USD', period: 'MONTH' },
      showSalary: true,
      responsibilities: ['Diseñar y operar la API de pagos', 'Revisar código del equipo'],
      requirements: ['3 años con Node.js y TypeScript', 'SQL sólido'],
      benefits: ['Seguro médico', 'Horario flexible', 'Presupuesto de aprendizaje'],
    });
    const onsiteTitle = 'Analista de riesgo';
    await createPostedJob(page.request, orgId, {
      title: onsiteTitle,
      level: 'SENIOR',
      workplaceType: 'ONSITE',
      employmentType: 'CONTRACT',
      location: { country: 'GT', city: 'Ciudad de Guatemala' },
      salary: { min: 30000, max: 42000, currency: 'USD', period: 'YEAR' },
      showSalary: false,
    });

    // --- Asistente: el paso Datos con los campos nuevos --------------------------------------
    await page.goto('/app/jobs/new');
    await page.getByLabel(t('jobPosting.employment')).selectOption('FULL_TIME');
    await page
      .getByRole('group', { name: t('jobPosting.workplace') })
      .getByText(t('careers.posting.workplace.HYBRID'))
      .click();
    await page.getByLabel(t('jobPosting.country')).selectOption('SV');
    await page.getByLabel(t('jobPosting.city')).fill('San Salvador');
    await page.getByRole('button', { name: t('jobPosting.salaryAdd') }).click();
    await page.getByLabel(t('jobPosting.salaryMin')).fill('1,500');
    await page.getByLabel(t('jobPosting.salaryMax')).fill('2,200');
    const resp = page.getByRole('textbox', { name: t('jobPosting.responsibilities') });
    await resp.fill('Mantener la API de cobros');
    await resp.press('Enter');
    await resp.fill('x');
    await resp.press('Enter');
    await expect(page.getByText(t('jobPosting.listInvalid'))).toBeVisible();
    await resp.fill('Acompañar a producto en el discovery');
    await resp.press('Enter');
    await expect(
      page.getByRole('list', { name: t('jobPosting.responsibilities') }).getByRole('listitem'),
    ).toHaveCount(2);
    expect(await seriousViolations(page), 'wizard posting fields').toEqual([]);
    await shot(page, 'wizard-posting-dark-1440');

    // --- Visitante anónimo: página de la empresa --------------------------------------------
    const visitor = await browser.newContext({
      locale: 'es-ES',
      viewport: { width: 1440, height: 900 },
    });
    const v = await visitor.newPage();
    const problems = await watchProblems(v);
    await v.goto(`/careers/${slug}`);
    await expect(v.getByRole('heading', { level: 1, name: orgName })).toBeVisible();
    // La frase del héroe sale del "sobre nosotros" (y el texto completo vuelve en "La empresa").
    await expect(v.getByText(/procesa pagos para comercios/).first()).toBeVisible();
    // El sitio aparece en el héroe, la ficha de la empresa y el cierre: todos sin seguimiento.
    const sites = v.getByRole('link', { name: /lumen\.example/ });
    expect(await sites.count()).toBeGreaterThan(0);
    for (const site of await sites.all()) {
      await expect(site).toHaveAttribute('rel', 'noopener noreferrer nofollow');
      await expect(site).toHaveAttribute('href', 'https://lumen.example/');
    }
    const logoImg = v.locator(`img[src^="/api/v1/careers/${slug}/logo?v="]`).first();
    await expect(logoImg).toBeVisible();
    expect(await logoImg.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    // Filtro de modalidad (menú de casillas) sincronizado con la URL.
    await v
      .getByRole('button', { name: new RegExp(`^${t('careers.manifest.facetWorkplace')}`) })
      .click();
    await v
      .getByRole('group', { name: t('careers.manifest.facetWorkplace') })
      .getByText(t('careers.posting.workplace.REMOTE'))
      .click();
    await expect(v).toHaveURL(/workplace=REMOTE/);
    await expect(v.getByRole('link', { name: new RegExp(onsiteTitle) })).toHaveCount(0);
    await expect(v.getByRole('link', { name: new RegExp(remoteTitle) })).toBeVisible();
    // Atrás vuelve a la lista sin filtros.
    await v.goBack();
    await expect(v).toHaveURL(new RegExp(`/careers/${slug}$`));
    await expect(v.getByRole('link', { name: new RegExp(onsiteTitle) })).toBeVisible();
    await v.goto(`/careers/${slug}?workplace=ONSITE`);
    await expect(v.getByRole('link', { name: new RegExp(remoteTitle) })).toHaveCount(0);
    // Un link con una modalidad que ninguna vacante tiene: se ignora y la URL se limpia.
    await v.goto(`/careers/${slug}?workplace=HYBRID&level=SENIOR`);
    await expect(v).toHaveURL(new RegExp(`/careers/${slug}\\?level=SENIOR$`));
    await expect(v.getByRole('link', { name: new RegExp(onsiteTitle) })).toBeVisible();
    // Búsqueda: "/" la enfoca y filtra al escribir.
    await v.goto(`/careers/${slug}`);
    const searchbox = v.getByRole('searchbox', { name: t('careers.manifest.searchLabel') });
    // El atajo vive en un efecto: se reintenta hasta que la página terminó de hidratar.
    await expect(async () => {
      await v.keyboard.press('/');
      await expect(searchbox).toBeFocused({ timeout: 1_000 });
    }).toPass();
    await expect(searchbox).toHaveValue('');
    await v.keyboard.type('riesgo');
    await expect(v.getByRole('link', { name: new RegExp(remoteTitle) })).toHaveCount(0);
    await expect(v).toHaveURL(/q=riesgo/);
    // 320 px: las facetas viven en una hoja inferior (diálogo modal) y nada se desborda.
    await v.setViewportSize({ width: 320, height: 800 });
    await v.goto(`/careers/${slug}`);
    await v.getByRole('button', { name: new RegExp(`^${t('careers.manifest.filters')}`) }).click();
    const filterSheet = v.getByRole('dialog', { name: t('careers.manifest.filtersTitle') });
    await expect(filterSheet).toBeVisible();
    expect(await seriousViolations(v), 'filter sheet 320').toEqual([]);
    const overflow = await v.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, 'horizontal overflow at 320px').toBe(false);
    await v.keyboard.press('Escape');
    await expect(filterSheet).toHaveCount(0);
    // Preferencias en móvil con la página desplazada: la hoja va pegada al borde inferior de la
    // ventana (la barra no puede ser el bloque contenedor de sus hijos fixed).
    await v.mouse.wheel(0, 600);
    await expect(v.locator('[data-careers-masthead]')).toHaveAttribute('data-scrolled', '');
    await v.getByRole('button', { name: t('careers.masthead.prefs') }).click();
    const prefsSheet = v.getByRole('dialog', { name: t('careers.masthead.prefsTitle') });
    await expect(prefsSheet).toBeVisible();
    // La hoja entra deslizándose: se espera a que termine (borde inferior = alto de la ventana).
    await expect
      .poll(async () => {
        const box = await prefsSheet.boundingBox();
        return box === null ? null : Math.round(box.y + box.height);
      })
      .toBe(800);
    expect((await prefsSheet.boundingBox())?.height ?? 0).toBeGreaterThan(150);
    expect((await v.locator('[data-careers-masthead]').boundingBox())?.y).toBe(0);
    await v.keyboard.press('Escape');
    await expect(prefsSheet).toHaveCount(0);
    // Filas a 320 px: los datos de cada vacante se acomodan en líneas dentro de su fila (el stack
    // solo aparece desde lg) y nada se sale por la derecha.
    const clipped = await v.evaluate(() =>
      [...document.querySelectorAll('article')].flatMap((row) => {
        const box = row.getBoundingClientRect();
        return [...row.querySelectorAll('p > span')]
          .filter((item) => item.getClientRects().length > 0)
          .filter((item) => item.getBoundingClientRect().right > box.right + 0.5)
          .map((item) => item.textContent);
      }),
    );
    expect(clipped, 'row meta clipped at 320px').toEqual([]);
    await v.setViewportSize({ width: 1440, height: 900 });
    await v.goto(`/careers/${slug}`);
    expect(await seriousViolations(v), 'branded careers page').toEqual([]);
    // Resumen público (A2): el salario publicado sale en su fila; el oculto, en ninguna parte de la
    // página ni del insertable. Los beneficios de las vacantes tienen su sección y entrada en el
    // índice, y el proceso dice su modo y duración en cada fila.
    const remoteRow = v.locator('article').filter({ hasText: remoteTitle });
    // En español: "1.800-2.600 USD al mes".
    await expect(remoteRow).toContainText(/1\.800.2\.600\s?USD/);
    await expect(remoteRow).toContainText('Voz + reto · 1 h 37 min');
    const onsiteRow = v.locator('article').filter({ hasText: onsiteTitle });
    await expect(onsiteRow).not.toContainText('USD');
    for (const html of [
      await v.content(),
      await (await v.request.get(`/careers/${slug}/embed`)).text(),
    ]) {
      // Formateado (30.000, 30,000, 30 000) o crudo en las props del cliente ("min":30000).
      expect(html).not.toMatch(/\b30[.,\s\u00a0\u202f]?000\b|\b42[.,\s\u00a0\u202f]?000\b/);
      for (const field of ['showSalary', 'salaryMin', 'salaryMax']) {
        expect(html).not.toContain(field);
      }
    }
    const benefits = v.locator('#beneficios');
    await expect(
      benefits.getByRole('heading', { name: t('careers.benefits.title') }),
    ).toBeVisible();
    await expect(benefits).toContainText('Seguro médico');
    await expect(
      v
        .getByRole('navigation', { name: t('careers.masthead.sections') })
        .getByRole('link', { name: t('careers.masthead.benefits') }),
    ).toHaveAttribute('href', '#beneficios');
    // Página insertable enmarcada por otro documento con el script del snippet: el iframe toma el
    // alto del contenido (no se queda en los 480 px iniciales). 360 px: una columna.
    const host = await visitor.newPage();
    const webOrigin = new URL(v.url()).origin;
    // Sitio "de la empresa" en OTRO origen: un servidor HTTP local de la prueba (un documento
    // simulado con route() cuenta como red pública y Chrome bloquea el iframe hacia localhost).
    const hostHtml = `<!doctype html><html><body style="margin:0">
      <iframe id="hm" src="${webOrigin}/careers/${slug}/embed?theme=light"
        style="display:block;width:360px;height:480px;border:0"></iframe>
      <script>
        var frame = document.getElementById('hm');
        window.addEventListener('message', function (event) {
          if (event.origin !== ${JSON.stringify(webOrigin)} || event.source !== frame.contentWindow) return;
          var data = event.data;
          if (!data || data.type !== 'hiremind:embed:height' || typeof data.height !== 'number') return;
          frame.style.height = Math.min(Math.max(Math.round(data.height), 240), 20000) + 'px';
        });
      </script></body></html>`;
    const hostServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(hostHtml);
    });
    await new Promise<void>((resolve) => hostServer.listen(0, '127.0.0.1', resolve));
    const { port } = hostServer.address() as AddressInfo;
    await host.goto(`http://127.0.0.1:${String(port)}/`);
    const frameHeight = () =>
      host.evaluate(() => document.getElementById('hm')?.getBoundingClientRect().height ?? 0);
    // Las filas compactas pueden medir menos que los 480 px iniciales: el iframe sigue al
    // contenido hacia arriba o hacia abajo, nunca se queda en el alto inicial.
    const content = () =>
      host
        .frameLocator('#hm')
        .locator('#hm-embed-content')
        .evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
    await expect.poll(frameHeight).not.toBe(480);
    await expect
      .poll(async () => Math.abs((await frameHeight()) - (await content())))
      .toBeLessThanOrEqual(2);
    await host.close();
    hostServer.close();
    await shot(v, 'company-dark-1440');
    const orgOg = await v.locator('meta[property="og:image"]').getAttribute('content');
    expect(await v.locator('meta[name="twitter:card"]').getAttribute('content')).toBe(
      'summary_large_image',
    );
    // Una sola tarjeta por idioma: la misma URL para X y alt traducido con el nombre.
    expect(new URL(orgOg ?? '', URLS.web).pathname).toBe(`/careers/${slug}/og/es`);
    expect(await v.locator('meta[name="twitter:image"]').getAttribute('content')).toBe(orgOg);
    expect(await v.locator('meta[property="og:image:alt"]').getAttribute('content')).toBe(
      t('careers.og.orgAlt', { org: orgName }),
    );

    // --- Ficha pública de la vacante ---------------------------------------------------------
    await v.goto(`/careers/${slug}/${remoteId}`);
    await expect(v.getByRole('heading', { level: 1, name: remoteTitle })).toBeVisible();
    await expect(v.getByText(t('careers.posting.workplace.REMOTE')).first()).toBeVisible();
    await expect(v.getByText(/2\D?600/).first()).toBeVisible();
    for (const key of ['responsibilities', 'requirements', 'benefits']) {
      await expect(v.getByRole('heading', { name: t(`careers.posting.${key}`) })).toBeVisible();
    }
    await expect(v.getByText('Presupuesto de aprendizaje')).toBeVisible();
    const linkedin = v.getByRole('link', { name: new RegExp(t('careers.share.linkedin')) });
    await expect(linkedin).toHaveAttribute('rel', 'noopener noreferrer');
    expect(await linkedin.getAttribute('href')).toContain(
      encodeURIComponent(`/careers/${slug}/${remoteId}`),
    );
    const whatsapp = v.getByRole('link', { name: new RegExp(t('careers.share.whatsapp')) });
    expect(await whatsapp.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\?text=/);
    await expect(v.getByRole('button', { name: t('careers.share.copy') })).toBeVisible();
    // Sin datos estructurados JSON-LD en la ficha.
    await expect(v.locator('script[type="application/ld+json"]')).toHaveCount(0);
    expect(await seriousViolations(v), 'job page').toEqual([]);
    await shot(v, 'job-dark-1440');
    const jobOg = await v.locator('meta[property="og:image"]').getAttribute('content');
    expect(await v.locator('meta[name="twitter:image"]').getAttribute('content')).toBe(jobOg);
    expect(await v.locator('meta[property="og:image:alt"]').getAttribute('content')).toBe(
      t('careers.og.jobAlt', { title: remoteTitle, org: orgName }),
    );

    // La vacante presencial no muestra salario (showSalary = false).
    const onsite = await v.request.get(`/api/v1/careers/${slug}`);
    const onsiteJob = (
      (await onsite.json()) as { jobs: { id: string; title: string }[] }
    ).jobs.find((job) => job.title === onsiteTitle);
    expect(onsiteJob).toBeTruthy();
    await v.goto(`/careers/${slug}/${onsiteJob?.id ?? ''}`);
    await expect(v.getByText(/42\D?000/)).toHaveCount(0);
    await expect(v.getByText('Ciudad de Guatemala').first()).toBeVisible();

    // --- Sitemap ------------------------------------------------------------------------------
    const index = await v.request.get('/sitemap.xml');
    expect(index.status()).toBe(200);
    expect(index.headers()['content-type']).toContain('xml');
    const indexXml = await index.text();
    expect(indexXml).toContain('<sitemapindex');
    expect(indexXml).toContain('/sitemaps/careers/0.xml');
    const sheet = await v.request.get('/sitemaps/careers/0.xml');
    expect(sheet.status()).toBe(200);
    const sheetXml = await sheet.text();
    expect(sheetXml).toContain(`/careers/${slug}/${remoteId}</loc>`);
    expect(sheetXml).toContain(`/careers/${slug}</loc>`);
    expect((await v.request.get('/sitemaps/careers/abc.xml')).status()).toBe(404);
    const robots = await (await v.request.get('/robots.txt')).text();
    expect(robots).toMatch(/Sitemap: .*\/sitemap\.xml/);

    // --- Imágenes OG (PNG generado en el servidor, sin fetch a terceros) ---------------------
    for (const [name, url] of [
      ['og-company', orgOg],
      ['og-job', jobOg],
    ] as const) {
      expect(url, name).toBeTruthy();
      const res = await v.request.get(new URL(url ?? '', URLS.web).pathname);
      expect(res.status(), name).toBe(200);
      expect(res.headers()['content-type']).toBe('image/png');
      // Caché compartida corta en el CDN: cada visita de un bot no vuelve a dibujar la tarjeta.
      expect(res.headers()['cache-control'], name).toContain('s-maxage=600');
      const png = await res.body();
      expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(png.readUInt32BE(16)).toBe(1200);
      expect(png.readUInt32BE(20)).toBe(630);
      if (SHOTS) writeFileSync(join(SHOTS, `${name}.png`), png);
    }
    // Idioma fuera de la lista blanca o vacante inexistente: 404 sin dibujar nada.
    expect((await v.request.get(`/careers/${slug}/og/fr`)).status()).toBe(404);
    expect(
      (await v.request.get(`/careers/${slug}/00000000-0000-4000-8000-000000000001/og/es`)).status(),
    ).toBe(404);

    expect(problems.console, 'console errors').toEqual([]);
    expect(await cspViolations(v), 'CSP violations').toEqual([]);

    // --- Capturas: claro y móvil --------------------------------------------------------------
    if (SHOTS) {
      await v.goto(`/careers/${slug}/${remoteId}`);
      await v.setViewportSize({ width: 375, height: 812 });
      await shot(v, 'job-dark-375');
      await v.goto(`/careers/${slug}`);
      await shot(v, 'company-dark-375');
      await visitor.addCookies([{ name: 'hm_theme', value: 'light', url: URLS.web }]);
      await v.reload();
      await shot(v, 'company-light-375');
      await v.goto(`/careers/${slug}/${remoteId}`);
      await shot(v, 'job-light-375');
      await v.setViewportSize({ width: 1440, height: 900 });
      await shot(v, 'job-light-1440');
      await v.goto(`/careers/${slug}`);
      await shot(v, 'company-light-1440');

      await page.goto('/app/settings/careers');
      await expect(page.getByText(t('careersBranding.logoRemove'))).toBeVisible();
      await page.context().addCookies([{ name: 'hm_theme', value: 'light', url: URLS.web }]);
      await page.reload();
      await expect(page.getByText(t('careersBranding.logoRemove'))).toBeVisible();
      await shot(page, 'branding-settings-light-1440');
      await page.setViewportSize({ width: 375, height: 812 });
      await shot(page, 'branding-settings-light-375');
      await page.goto(`/app/jobs/${remoteId}`);
      await expect(page.getByRole('heading', { name: t('jobPosting.title') })).toBeVisible();
      await shot(page, 'job-detail-posting-light-375');
      await page.context().addCookies([{ name: 'hm_theme', value: 'dark', url: URLS.web }]);
      await page.goto('/app/settings/careers');
      await expect(page.getByText(t('careersBranding.logoRemove'))).toBeVisible();
      await shot(page, 'branding-settings-dark-375');
      await page.goto('/app/jobs/new');
      await page.getByRole('button', { name: t('jobPosting.salaryAdd') }).click();
      await shot(page, 'wizard-posting-dark-375');
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/app/jobs/${remoteId}`);
      await page.getByRole('button', { name: t('jobPosting.edit') }).click();
      await shot(page, 'job-detail-posting-edit-dark-1440');
      await page.context().addCookies([{ name: 'hm_theme', value: 'light', url: URLS.web }]);
      await page.goto('/app/jobs/new');
      await page.getByRole('button', { name: t('jobPosting.salaryAdd') }).click();
      await shot(page, 'wizard-posting-light-1440');
    }

    // --- Edición desde la ficha de la vacante -------------------------------------------------
    await page.context().addCookies([{ name: 'hm_theme', value: 'dark', url: URLS.web }]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/app/jobs/${remoteId}`);
    await page.getByRole('button', { name: t('jobPosting.edit') }).click();
    await page.getByLabel(t('jobPosting.city')).fill('San Salvador');
    await page.getByRole('button', { name: t('jobPosting.save') }).click();
    await expect(page.getByText(t('jobPosting.saved'))).toBeVisible();
    await expect(page.getByText('San Salvador').first()).toBeVisible();
    expect(await seriousViolations(page), 'job detail posting').toEqual([]);

    // Quitar el logo: el proxy deja de servirlo.
    await page.goto('/app/settings/careers');
    await page.getByRole('button', { name: t('careersBranding.logoRemove') }).click();
    await expect(page.getByText(t('careersBranding.logoRemoved'))).toBeVisible();
    // El botón desaparece con el logo: el foco pasa al campo de subir, no al <body>.
    await expect(page.locator('#branding-logo')).toBeFocused();
    expect((await page.request.get(`/api/v1/careers/${slug}/logo`)).status()).toBe(404);
    await visitor.close();
  });

  test('company brand layer: color, tagline and response commitment on the public page', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    await muteTours(page.context());
    const orgName = `Volcán Brand ${Date.now().toString(36)}`;
    const api = await apiClient();
    const reg = await api.post('/v1/auth/register', {
      data: {
        organizationName: orgName,
        name: 'Bea Brand',
        email: uniqueEmail('brand-owner'),
        password: PASSWORD,
        locale: 'es',
      },
    });
    expect(reg.status(), await reg.text()).toBe(201);
    const session = (await reg.json()) as Session;
    await page.context().addCookies((await api.storageState()).cookies);
    await api.dispose();
    const slug = session.organization.slug;

    // --- Ajustes: el color inválido se marca y el válido se guarda con su vista previa ---------
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/app/settings/careers');
    const hex = page.getByLabel(t('careersBranding.brand.colorHex'));
    await hex.fill('#000;}body{display:none');
    await page.getByRole('button', { name: t('careersBranding.brand.save') }).click();
    await expect(page.getByText(t('careersBranding.brand.colorInvalid'))).toBeVisible();
    await hex.fill('#0F766E');
    const tagline = 'Software contable para pymes de Centroamérica';
    await page.getByLabel(t('careersBranding.brand.tagline')).fill(tagline);
    await page.getByLabel(t('careersBranding.brand.sla')).fill('5');
    await page.getByRole('button', { name: t('careersBranding.brand.save') }).click();
    await expect(page.getByText(t('careersBranding.brand.stateSaved'))).toBeVisible();
    expect(await seriousViolations(page), 'brand settings').toEqual([]);
    await shot(page, 'brand-settings-dark-1440');

    // --- Visitante: <style nonce> con los tokens AA, sin violaciones de la CSP ----------------
    const tokens = deriveBrandTokens('#0f766e') as BrandTokens;
    expect(tokens).not.toBeNull();
    const visitor = await browser.newContext({
      locale: 'es-ES',
      viewport: { width: 1440, height: 900 },
    });
    const v = await visitor.newPage();
    const problems = await watchProblems(v);
    await v.goto(`/careers/${slug}`);
    await expect(v.getByRole('heading', { level: 1, name: orgName })).toBeVisible();
    await expect(v.getByText(tagline).first()).toBeVisible();
    await expect(v.getByText(`${orgName} responde en ≤ 5 días hábiles`).first()).toBeVisible();
    const style = v.locator('style[data-brand-css]');
    await expect(style).toHaveCount(1);
    // El nonce real lo oculta el navegador del atributo; la propiedad sí lo conserva.
    expect(await style.evaluate((el: HTMLStyleElement) => el.nonce.length)).toBeGreaterThan(0);
    const brandVar = () =>
      v
        .locator('[data-careers-brand]')
        .first()
        .evaluate((el) => getComputedStyle(el).getPropertyValue('--hm-brand').trim());
    expect(await brandVar()).toBe(tokens.dark.brand);
    // Ningún style="" en el HTML del servidor (CSP solo con nonce).
    const html = await (await v.request.get(`/careers/${slug}`)).text();
    expect(html).not.toMatch(/\sstyle="/);
    await visitor.addCookies([{ name: 'hm_theme', value: 'light', url: URLS.web }]);
    await v.reload();
    expect(await brandVar()).toBe(tokens.light.brand);
    await shot(v, 'brand-company-light-1440');
    expect(problems.console, 'console errors').toEqual([]);
    expect(await cspViolations(v), 'CSP violations').toEqual([]);
    await visitor.close();
  });
});
