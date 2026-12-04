import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { URLS } from '../support/env.js';
import { cspViolations, msg, muteTours, watchProblems } from '../support/helpers.js';

/**
 * Compartir el informe: el reclutador crea un enlace de solo lectura, alguien sin sesión lo abre
 * (contexto anónimo), se revisa accesibilidad, cabeceras y CSP; al revocarlo, el mismo enlace
 * muestra la página genérica "enlace no disponible". También la vista de impresión del reclutador.
 */
async function seriousViolations(page: Page): Promise<string[]> {
  await page.waitForLoadState('networkidle');
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test('share a report: create → open anonymously → revoke → unavailable', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await muteTours(page.context());
  await page.goto('/');
  await page
    .getByRole('button', { name: msg('es', 'landing.demo.cta') })
    .first()
    .click();
  await page.waitForURL('**/app');
  const info = await page.request.get('/api/v1/demo/session');
  const { sampleInterviewId } = (await info.json()) as { sampleInterviewId: string };

  await page.goto(`/app/interviews/${sampleInterviewId}`);
  await page.getByRole('button', { name: msg('es', 'share.open'), exact: true }).click();
  const dialog = page.getByRole('dialog', { name: msg('es', 'share.title') });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: '7 días' })).toBeChecked();
  await dialog
    .locator('label')
    .filter({ hasText: /^\W*1 día$/ })
    .click();
  await expect(dialog.getByRole('radio', { name: '1 día' })).toBeChecked();
  await dialog.getByRole('button', { name: msg('es', 'share.create') }).click();
  const code = dialog.locator('pre, code').filter({ hasText: '/r/' }).first();
  await expect(code).toBeVisible();
  const url = (await code.textContent())?.trim() ?? '';
  expect(url).toMatch(new RegExp(`^${URLS.web}/r/[A-Za-z0-9_-]{43}$`));
  expect(await seriousViolations(page), 'share dialog').toEqual([]);

  // Contexto anónimo: sin cookies de la sesión del reclutador.
  const anon = await browser.newContext();
  const reader = await anon.newPage();
  const problems = await watchProblems(reader);
  const response = await reader.goto(url);
  expect(response?.status()).toBe(200);
  const headers = response?.headers() ?? {};
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['x-robots-tag']).toContain('noindex');
  expect(headers['cache-control']).toContain('no-store');
  expect(headers['content-security-policy']).toMatch(/script-src[^;]*'nonce-/);
  await expect(reader.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(reader.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  await expect(reader.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(reader.getByRole('button', { name: msg('es', 'share.print.action') })).toBeVisible();
  // Sin correo ni audio en la vista pública.
  expect(await reader.locator('audio').count()).toBe(0);
  expect(await reader.locator('main').textContent()).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
  for (const theme of ['dark', 'light'] as const) {
    await anon.addCookies([{ name: 'hm_theme', value: theme, url: URLS.web }]);
    await reader.reload();
    await expect(reader.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await seriousViolations(reader), `shared page ${theme}`).toEqual([]);
  }
  // Al imprimir: sin cabecera ni botones.
  await reader.emulateMedia({ media: 'print' });
  await expect(reader.getByRole('button', { name: msg('es', 'share.print.action') })).toBeHidden();
  await expect(reader.locator('header').first()).toBeHidden();
  await reader.emulateMedia({ media: 'screen' });
  expect(await cspViolations(reader)).toEqual([]);
  expect(problems.console).toEqual([]);

  // El reclutador ve la visita y revoca.
  await dialog.getByRole('button', { name: msg('es', 'share.close') }).click();
  await page.getByRole('button', { name: msg('es', 'share.open'), exact: true }).click();
  await expect(dialog.getByText(/visita/)).toBeVisible();
  await dialog
    .getByRole('button', { name: msg('es', 'share.revoke.action') })
    .first()
    .click();
  await dialog.getByRole('button', { name: msg('es', 'share.revoke.yes') }).click();
  await expect(dialog.getByText(msg('es', 'share.active.empty'))).toBeVisible();

  await reader.reload();
  await expect(
    reader.getByRole('heading', { name: msg('es', 'share.public.unavailableTitle') }),
  ).toBeVisible();
  expect(await seriousViolations(reader), 'unavailable page').toEqual([]);

  // Un token inventado da exactamente la misma página.
  await reader.goto(`/r/${'x'.repeat(43)}`);
  await expect(
    reader.getByRole('heading', { name: msg('es', 'share.public.unavailableTitle') }),
  ).toBeVisible();
  await anon.close();
});

test('recruiter print view: clean document without the console chrome', async ({ page }) => {
  await muteTours(page.context());
  await page.goto('/');
  await page
    .getByRole('button', { name: msg('es', 'landing.demo.cta') })
    .first()
    .click();
  await page.waitForURL('**/app');
  const info = await page.request.get('/api/v1/demo/session');
  const { sampleInterviewId } = (await info.json()) as { sampleInterviewId: string };
  await page.goto(`/app/interviews/${sampleInterviewId}`);
  const link = page.getByRole('link', { name: msg('es', 'share.print.action') });
  await expect(link).toHaveAttribute('href', /\/report\/print\?auto=1$/);
  // Sin ?auto=1 para que no abra el diálogo de impresión en la prueba.
  await page.goto(`/app/interviews/${sampleInterviewId}/report/print`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await seriousViolations(page), 'print view').toEqual([]);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('navigation').first()).toBeHidden();
  await expect(page.getByRole('button', { name: msg('es', 'share.print.action') })).toBeHidden();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});
