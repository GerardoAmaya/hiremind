import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cloneReportedInterview } from '../support/db.js';
import { URLS } from '../support/env.js';
import { cspViolations, msg, muteTours } from '../support/helpers.js';

/**
 * Comparar candidatos: desde la vacante de la empresa demo (con dos informes más clonados del de
 * ejemplo) se abre la comparación con Cmd+K, se ve la matriz con la marca "Mejor", se agrega un
 * candidato desde el ranking, una evidencia lleva al informe completo, y la página pasa axe en
 * ambos temas y no desborda a 375 px.
 */
async function seriousViolations(page: Page): Promise<string[]> {
  await page.waitForLoadState('networkidle');
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test.describe('compare candidates', () => {
  test('matrix, ranking, evidence link, axe and 375 px', async ({ page, context }) => {
    await muteTours(context);
    await page.goto('/');
    await page
      .getByRole('button', { name: msg('es', 'landing.demo.cta') })
      .first()
      .click();
    await page.waitForURL('**/app');
    const info = await page.request.get('/api/v1/demo/session');
    const { sampleInterviewId } = (await info.json()) as { sampleInterviewId: string };
    await cloneReportedInterview(sampleInterviewId, 'Grace Hopper', 91);
    await cloneReportedInterview(sampleInterviewId, 'Linus Torvalds', 40);

    // Ficha de la vacante (desde la entrevista de ejemplo) y Cmd+K -> "Comparar candidatos".
    await page.goto(`/app/interviews/${sampleInterviewId}`);
    await page.locator('main a[href^="/app/jobs/"]').first().click();
    await page.waitForURL(/\/app\/jobs\/[0-9a-f-]{36}$/);
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox').fill(msg('es', 'nav.actions.compareCandidates'));
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/app\/jobs\/[0-9a-f-]{36}\/compare/);

    const matrix = page.getByRole('region', { name: msg('es', 'compare.matrix.region') });
    await expect(matrix).toBeVisible();
    // Por defecto los 3 mejores por puntaje: Grace (91) primero.
    await expect(matrix.getByRole('columnheader').nth(1)).toContainText('Grace Hopper');
    await expect(matrix.getByText(msg('es', 'compare.matrix.best')).first()).toBeVisible();
    expect(await seriousViolations(page), 'compare (dark)').toEqual([]);
    expect(await cspViolations(page), 'CSP on compare').toEqual([]);

    // Quitar a uno desde la barra y volver a agregarlo desde el ranking (con teclado).
    await page
      .getByRole('button', {
        name: msg('es', 'compare.pick.remove', { name: 'Linus Torvalds' }),
      })
      .click();
    await expect(matrix.getByRole('columnheader')).toHaveCount(3);
    const box = page.getByRole('checkbox', {
      name: msg('es', 'compare.ranking.toggle', { name: 'Linus Torvalds' }),
    });
    await box.focus();
    await page.keyboard.press('Space');
    await expect(matrix.getByRole('columnheader')).toHaveCount(4);
    expect(new URL(page.url()).searchParams.get('ids')?.split(',')).toHaveLength(3);

    // Tema claro: mismo resultado de axe.
    await context.addCookies([{ name: 'hm_theme', value: 'light', url: URLS.web }]);
    await page.reload();
    await expect(matrix).toBeVisible();
    expect(await seriousViolations(page), 'compare (light)').toEqual([]);

    // 375 px: la matriz se desplaza dentro de su región; la página no desborda.
    await page.setViewportSize({ width: 375, height: 800 });
    await page.reload();
    await expect(matrix).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    expect(await matrix.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Una evidencia abre el informe completo de ese candidato.
    const chip = matrix.locator('a[href*="?ev="]').first();
    const href = (await chip.getAttribute('href')) ?? '';
    expect(href).toMatch(/^\/app\/interviews\/[0-9a-f-]{36}\?ev=[sc]\.\d+\.\d+#report$/);
    await chip.click();
    await page.waitForURL(/\/app\/interviews\/[0-9a-f-]{36}\?ev=/);
    await expect(page.locator('#report-title')).toBeVisible();
  });
});
