import { expect, test } from '@playwright/test';
import { grantPlatformAdmin } from '../support/db.js';
import {
  inviteLinkFor,
  msg,
  muteTours,
  PASSWORD,
  registerOrg,
  uniqueEmail,
} from '../support/helpers.js';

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

/**
 * Journey 4b · Personas: el admin suspende una cuenta desde /admin/users con motivo; la persona ya
 * no entra con su contraseña (ve el aviso de cuenta suspendida) y, al reactivarla, vuelve a entrar.
 */
test('platform admin: suspends a person (login blocked) and reactivates them', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const personContext = await browser.newContext({ locale: 'es-ES' });
  await muteTours(personContext);
  const person = await personContext.newPage();
  const personEmail = uniqueEmail('person');
  const target = await registerOrg(person.request, {
    organizationName: `Persona ${Date.now().toString(36)}`,
    name: 'Pablo Persona',
    email: personEmail,
  });

  const adminContext = await browser.newContext({ locale: 'es-ES' });
  await muteTours(adminContext);
  const admin = await adminContext.newPage();
  const adminEmail = uniqueEmail('people-admin');
  await registerOrg(admin.request, {
    organizationName: `Plataforma P ${Date.now().toString(36)}`,
    name: 'Ada Admin',
    email: adminEmail,
  });
  expect(grantPlatformAdmin(adminEmail)).toContain('updated');

  // Buscar en la lista y abrir el detalle.
  await admin.goto('/admin/users');
  await expect(
    admin.getByRole('heading', { level: 1, name: t('admin.users.title') }),
  ).toBeVisible();
  await admin.getByRole('searchbox', { name: t('admin.users.search') }).fill(personEmail);
  await admin.getByRole('link', { name: 'Pablo Persona' }).click();
  await expect(admin).toHaveURL(new RegExp(`/admin/users/${target.user.id}$`));

  const reason = 'Prueba E2E: actividad sospechosa en la cuenta';
  const act = async (button: string, submit: string) => {
    await admin.getByRole('button', { name: button, exact: true }).click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByRole('textbox', { name: t('admin.userSuspend.reason') }).fill(reason);
    await dialog
      .getByRole('textbox', { name: t('admin.userSuspend.confirm', { email: personEmail }) })
      .fill(personEmail);
    await dialog.getByRole('button', { name: submit }).click();
  };
  await act(t('admin.userDetail.suspend'), t('admin.userSuspend.suspend.submit'));
  await expect(admin.getByText(t('admin.userDetail.notice.suspended'))).toBeVisible();

  // La sesión abierta ya no sirve y el login con contraseña queda bloqueado.
  expect((await person.request.get('/api/v1/auth/me')).status()).toBe(401);
  await personContext.clearCookies();
  const login = async () => {
    await person.goto('/login');
    await person.getByRole('textbox', { name: t('login.email') }).fill(personEmail);
    await person.getByLabel(t('login.password'), { exact: true }).fill(PASSWORD);
    await person.getByRole('button', { name: t('login.submit'), exact: true }).click();
  };
  await login();
  await expect(person.getByText(t('apiError.account_suspended'))).toBeVisible();

  // Reactivar: vuelve a entrar.
  await act(t('admin.userDetail.reactivate'), t('admin.userSuspend.reactivate.submit'));
  await expect(admin.getByText(t('admin.userDetail.notice.reactivated'))).toBeVisible();
  await login();
  await expect(person).toHaveURL(/\/app/);

  await personContext.close();
  await adminContext.close();
});

/**
 * Journey 4c · Nueva empresa: el admin crea una empresa con su OWNER desde /admin/orgs. La API
 * solo manda la invitación de siempre (Mailpit); la persona la acepta con su propia contraseña y
 * entra a /app como OWNER de esa empresa. Luego el admin invita a un reclutador a la misma empresa.
 */
test('platform admin: creates a company and the invited owner accepts with a password', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const adminContext = await browser.newContext({ locale: 'es-ES' });
  await muteTours(adminContext);
  const admin = await adminContext.newPage();
  const adminEmail = uniqueEmail('create-admin');
  await registerOrg(admin.request, {
    organizationName: `Plataforma C ${Date.now().toString(36)}`,
    name: 'Ada Admin',
    email: adminEmail,
  });
  expect(grantPlatformAdmin(adminEmail)).toContain('updated');

  const companyName = `Nueva ${Date.now().toString(36)}`;
  const ownerEmail = uniqueEmail('new-owner');
  await admin.goto('/admin/orgs');
  await admin.getByRole('button', { name: `+ ${t('admin.orgs.create')}` }).click();
  const dialog = admin.getByRole('dialog', { name: t('admin.invite.createOrg.title') });
  await dialog
    .getByRole('textbox', { name: t('admin.invite.createOrg.organizationName') })
    .fill(companyName);
  await dialog
    .getByRole('textbox', { name: t('admin.invite.name'), exact: true })
    .fill('Olga Owner');
  await dialog
    .getByRole('textbox', { name: t('admin.invite.email'), exact: true })
    .fill(ownerEmail);
  await dialog.getByRole('button', { name: t('admin.invite.createOrg.submit') }).click();
  await expect(admin.getByText(t('admin.detail.notice.created'))).toBeVisible();
  await expect(admin.getByRole('heading', { level: 1, name: companyName })).toBeVisible();
  const invites = admin.getByRole('region', { name: t('admin.invite.pending.title') });
  await expect(invites.getByText(ownerEmail)).toBeVisible();

  // La persona acepta desde el correo con su propia contraseña: nadie la creó por ella.
  const ownerContext = await browser.newContext({ locale: 'es-ES' });
  await muteTours(ownerContext);
  const owner = await ownerContext.newPage();
  const link = await inviteLinkFor(owner.request, ownerEmail);
  await owner.goto(link);
  await expect(
    owner.getByRole('heading', { name: t('invite.headlineOrg', { organization: companyName }) }),
  ).toBeVisible();
  await owner.getByRole('textbox', { name: t('invite.name') }).fill('Olga Owner');
  await owner.getByLabel(t('invite.password'), { exact: true }).fill(PASSWORD);
  await owner.getByRole('button', { name: t('invite.submit') }).click();
  await expect(owner).toHaveURL(/\/app/);
  const me = await owner.request.get('/api/v1/auth/me');
  expect(me.status()).toBe(200);
  const session = (await me.json()) as { role: string; organization: { name: string } };
  expect(session.role).toBe('OWNER');
  expect(session.organization.name).toBe(companyName);

  // Ya no está pendiente; el admin invita a un reclutador a la misma empresa.
  await admin.reload();
  await expect(invites.getByText(t('admin.invite.pending.empty'))).toBeVisible();
  const recruiterEmail = uniqueEmail('new-recruiter');
  await admin.getByRole('button', { name: `+ ${t('admin.invite.pending.invite')}` }).click();
  const invite = admin.getByRole('dialog');
  await invite
    .getByRole('textbox', { name: t('admin.invite.name'), exact: true })
    .fill('Raúl Reclutador');
  await invite
    .getByRole('textbox', { name: t('admin.invite.email'), exact: true })
    .fill(recruiterEmail);
  await invite.getByRole('button', { name: t('admin.invite.person.submit') }).click();
  await expect(
    admin.getByText(t('admin.invite.pending.notice.sent', { email: recruiterEmail })),
  ).toBeVisible();
  expect(await inviteLinkFor(admin.request, recruiterEmail)).toMatch(/^\/invite\//);

  await ownerContext.close();
  await adminContext.close();
});
