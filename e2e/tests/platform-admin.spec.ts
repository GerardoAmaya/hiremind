import { expect, test } from '@playwright/test';
import { grantPlatformAdmin } from '../support/db.js';
import { msg, muteTours, registerOrg, uniqueEmail } from '../support/helpers.js';

const t = (key: string, values?: Record<string, string>) => msg('es', key, values);

/**
 * Journey 4 · panel de la plataforma (/admin): un usuario normal recibe el 404 de siempre (no se
 * revela que el panel existe); un admin concedido SOLO con el CLI oficial ve el resumen y suspende
 * otra empresa con motivo; los miembros de esa empresa ven la pantalla de empresa suspendida.
 */
test('platform admin: hidden for members, suspends an org, member sees the suspended page', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const memberContext = await browser.newContext({ locale: 'es-ES' });
  await muteTours(memberContext);
  const member = await memberContext.newPage();
  const target = await registerOrg(member.request, {
    organizationName: `Objetivo ${Date.now().toString(36)}`,
    name: 'Marta Miembro',
    email: uniqueEmail('member'),
  });

  // Sin isPlatformAdmin: 404 idéntico al de cualquier ruta inexistente.
  const hidden = await member.goto('/admin');
  expect(hidden?.status()).toBe(404);
  await expect(member.getByRole('heading', { name: t('notFound.title') })).toBeVisible();
  const api = await member.request.get('/api/v1/admin/overview');
  expect(api.status()).toBe(404);

  // Admin: empresa propia aparte; la bandera solo se concede por CLI contra la base.
  const adminContext = await browser.newContext({ locale: 'es-ES' });
  await muteTours(adminContext);
  const admin = await adminContext.newPage();
  const adminEmail = uniqueEmail('platform-admin');
  await registerOrg(admin.request, {
    organizationName: `Plataforma ${Date.now().toString(36)}`,
    name: 'Ada Admin',
    email: adminEmail,
  });
  expect(grantPlatformAdmin(adminEmail)).toContain('updated');

  const overview = await admin.goto('/admin');
  expect(overview?.status()).toBe(200);
  await expect(
    admin.getByRole('heading', { level: 1, name: t('admin.overview.title') }),
  ).toBeVisible();

  await admin.goto(`/admin/orgs/${target.organization.id}`);
  await admin.getByRole('button', { name: t('admin.detail.suspend'), exact: true }).click();
  const dialog = admin.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole('textbox', { name: t('admin.suspend.reason') })
    .fill('Prueba E2E: abuso simulado de la cuota de IA');
  await dialog
    .getByRole('textbox', { name: t('admin.suspend.confirm', { slug: target.organization.slug }) })
    .fill(target.organization.slug);
  await dialog.getByRole('button', { name: t('admin.suspend.suspend.submit') }).click();
  await expect(admin.getByText(t('admin.detail.notice.suspended'))).toBeVisible();

  // El miembro de la empresa suspendida ve la pantalla de suspensión en la consola.
  await member.goto('/app');
  await expect(
    member.getByRole('heading', {
      name: t('suspended.title', { organization: target.organization.name }),
    }),
  ).toBeVisible();

  await memberContext.close();
  await adminContext.close();
});
