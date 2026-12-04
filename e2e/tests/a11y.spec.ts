import { expect, test } from '@playwright/test';
import { grantPlatformAdmin } from '../support/db.js';
import { msg, muteTours, registerOrg, seriousViolations, uniqueEmail } from '../support/helpers.js';

/**
 * Accesibilidad (WCAG 2.1 A/AA con axe-core): ninguna violación seria ni crítica en la landing,
 * la consola, el informe de ejemplo y el panel de la plataforma. Se revisan ambos temas de color
 * donde aplica (oscuro por defecto).
 */
test.describe('accessibility smoke (axe)', () => {
  test('landing', async ({ page }) => {
    await page.goto('/');
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('demo console dashboard and sample report', async ({ page }) => {
    await muteTours(page.context());
    await page.goto('/');
    await page
      .getByRole('button', { name: msg('es', 'landing.demo.cta') })
      .first()
      .click();
    await page.waitForURL('**/app');
    await expect(page.getByRole('region', { name: msg('es', 'demo.banner.label') })).toBeVisible();
    expect(await seriousViolations(page), 'dashboard').toEqual([]);

    // Informe de la entrevista de ejemplo de la empresa demo.
    const info = await page.request.get('/api/v1/demo/session');
    expect(info.status()).toBe(200);
    const { sampleInterviewId } = (await info.json()) as { sampleInterviewId: string };
    await page.goto(`/app/interviews/${sampleInterviewId}`);
    await expect(page.locator('#report-title')).toBeVisible();
    expect(await seriousViolations(page), 'report').toEqual([]);
  });

  test('platform admin overview and organizations', async ({ page }) => {
    await muteTours(page.context());
    const email = uniqueEmail('a11y-admin');
    const own = await registerOrg(page.request, {
      organizationName: `A11y ${Date.now().toString(36)}`,
      name: 'Alba Accesible',
      email,
    });
    grantPlatformAdmin(email);
    await page.goto('/admin');
    await expect(
      page.getByRole('heading', { level: 1, name: msg('es', 'admin.overview.title') }),
    ).toBeVisible();
    expect(await seriousViolations(page), 'admin overview').toEqual([]);

    await page.goto('/admin/orgs');
    await expect(
      page.getByRole('heading', { level: 1, name: msg('es', 'admin.orgs.title') }),
    ).toBeVisible();
    expect(await seriousViolations(page), 'admin orgs').toEqual([]);

    // Diálogo "Nueva empresa" abierto.
    await page.getByRole('button', { name: `+ ${msg('es', 'admin.orgs.create')}` }).click();
    await expect(
      page.getByRole('dialog', { name: msg('es', 'admin.invite.createOrg.title') }),
    ).toBeVisible();
    expect(await seriousViolations(page), 'admin create org dialog').toEqual([]);
    await page.keyboard.press('Escape');

    // Detalle de empresa con invitaciones pendientes y el diálogo "Invitar persona".
    await page.goto(`/admin/orgs/${own.organization.id}`);
    await expect(
      page.getByRole('heading', { name: msg('es', 'admin.invite.pending.title') }),
    ).toBeVisible();
    expect(await seriousViolations(page), 'admin org detail').toEqual([]);
    await page
      .getByRole('button', { name: `+ ${msg('es', 'admin.invite.pending.invite')}` })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await seriousViolations(page), 'admin invite dialog').toEqual([]);
    await page.keyboard.press('Escape');

    await page.goto('/admin/users');
    await expect(
      page.getByRole('heading', { level: 1, name: msg('es', 'admin.users.title') }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Alba Accesible' })).toBeVisible();
    expect(await seriousViolations(page), 'admin users').toEqual([]);

    await page.getByRole('link', { name: 'Alba Accesible' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Alba Accesible' })).toBeVisible();
    expect(await seriousViolations(page), 'admin user detail').toEqual([]);
  });
});
