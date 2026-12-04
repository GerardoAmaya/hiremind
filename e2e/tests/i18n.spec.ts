import { expect, test } from '@playwright/test';
import { msg, muteTours, registerOrg, uniqueEmail } from '../support/helpers.js';

/**
 * Journey 5 · bilingüe: el selector de idioma cambia la landing y una página de la app sin cambiar
 * la URL (el idioma viaja en la cookie hm_locale), y la consola respeta la preferencia.
 */
test('language switch es/en on the landing, the login page and the console', async ({ page }) => {
  await muteTours(page.context());
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    msg('es', 'landing.titleLead'),
  );

  // Las opciones del selector son radios accesibles (ES / EN).
  await page
    .getByRole('group', { name: msg('es', 'common.language') })
    .getByText('EN')
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    msg('en', 'landing.titleLead'),
  );
  await expect(
    page.getByRole('button', { name: msg('en', 'landing.demo.cta') }).first(),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');

  // La preferencia sigue en otra página; allí se vuelve a español.
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: msg('en', 'login.title') })).toBeVisible();
  await page
    .getByRole('group', { name: msg('en', 'common.language') })
    .getByText('ES')
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { name: msg('es', 'login.title') })).toBeVisible();

  // La consola de la empresa también habla el idioma elegido.
  await registerOrg(page.request, {
    organizationName: `Bilingüe ${Date.now().toString(36)}`,
    name: 'Iris Idiomas',
    email: uniqueEmail('i18n'),
  });
  await page.goto('/');
  await page
    .getByRole('group', { name: msg('es', 'common.language') })
    .getByText('EN')
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('/app');
  const nav = page.getByRole('navigation', { name: msg('en', 'nav.label') });
  await expect(nav.getByRole('link', { name: msg('en', 'nav.items.jobs') })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
