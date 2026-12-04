import { expect, test } from '@playwright/test';
import { cspViolations, msg, watchProblems } from '../support/helpers.js';

/**
 * Journey 1 · visitante: landing sin errores ni violaciones de CSP, CTA alcanzable con teclado,
 * "Probar el demo" crea la empresa demo y abre la consola con el banner y el tour guiado, que se
 * recorre con flechas hasta el informe de la entrevista de ejemplo.
 */
test.describe('landing and public demo', () => {
  test('landing loads clean, the CTA is keyboard reachable and starts the demo tour', async ({
    page,
  }) => {
    const problems = await watchProblems(page);
    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    // CSP estricta con nonce por petición (sin 'unsafe-inline' en scripts).
    const csp = response?.headers()['content-security-policy'] ?? '';
    expect(csp).toMatch(/script-src[^;]*'nonce-/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');

    // Teclado: el primer Tab cae en "Saltar al contenido" y el CTA se alcanza con Tab.
    const cta = page.getByRole('button', { name: msg('es', 'landing.demo.cta') }).first();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: msg('es', 'landing.skip') })).toBeFocused();
    let reached = false;
    for (let i = 0; i < 25 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await cta.evaluate((el) => el === document.activeElement);
    }
    expect(reached, 'CTA reachable with Tab').toBe(true);

    expect(problems.console, 'console errors on the landing').toEqual([]);
    expect(await cspViolations(page), 'CSP violations on the landing').toEqual([]);

    // Enter sobre el CTA: crea la empresa demo y entra a la consola con la sesión iniciada.
    await page.keyboard.press('Enter');
    await page.waitForURL('**/app');
    await expect(page.getByRole('region', { name: msg('es', 'demo.banner.label') })).toBeVisible();
    await expect(page.getByText('TechTeam Solutions').first()).toBeVisible();

    // Tour del demo (primera visita): diálogo con foco, navegable con flechas.
    const dialog = page.getByRole('dialog', { name: msg('es', 'tours.demo.steps.welcome.title') });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.waitForURL(/\/app\/interviews\/[0-9a-f-]{36}$/);
    await expect(
      page.getByRole('dialog', { name: msg('es', 'tours.demo.steps.report.title') }),
    ).toBeVisible();
    // El informe de la entrevista de ejemplo está listo, con su veredicto.
    await expect(page.locator('#report-title')).toBeVisible();

    await page.keyboard.press('ArrowRight');
    await expect(
      page.getByRole('dialog', { name: msg('es', 'tours.demo.steps.recording.title') }),
    ).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(
      page.getByRole('dialog', { name: msg('es', 'tours.demo.steps.report.title') }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // El informe de ejemplo sigue a la vista, sin errores de consola ni de CSP en la consola.
    await expect(page.locator('#report-title')).toBeVisible();
    await expect(page.locator('#behavioral-title')).toBeVisible();
    expect(await cspViolations(page), 'CSP violations in the console').toEqual([]);
  });
});
