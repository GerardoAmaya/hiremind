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
 * Cuentas de candidato de punta a punta en el stack compilado (CSP estricta): entrar con link
 * mágico desde una vacante, completar el perfil importando un CV (propuesta revisable), aplicar
 * con un clic, seguir el estado y borrar la cuenta. Aislamiento: la sesión de candidato no abre
 * nada de empresa y la de empresa no abre la cuenta de candidato. axe en cada pantalla.
 *
 * La IA no está configurada en el E2E (cero gasto): la importación real responde "no disponible"
 * y la propuesta para la revisión se simula interceptando la respuesta en el navegador.
 *
 * CANDIDATE_SHOTS=<carpeta> guarda capturas (oscuro/claro, 1440 y 375).
 */
const t = (key: string, values?: Record<string, string>) => msg('es', key, values);
const ca = (key: string, values?: Record<string, string>) => t(`candidateAccount.${key}`, values);
const SHOTS = process.env.CANDIDATE_SHOTS;

/** Captura el estado actual en los dos temas y los dos anchos sin recargar (data-theme en vivo). */
async function shots(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const original = page.viewportSize() ?? { width: 1440, height: 900 };
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      // Solo las animaciones finitas: el pulso de "en revisión" es infinito.
      await page.evaluate(() =>
        Promise.all(
          document
            .getAnimations()
            .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => undefined)),
        ),
      );
      await page.screenshot({
        path: join(SHOTS, `${name}-${theme}-${String(width)}.png`),
        fullPage: true,
      });
    }
  }
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.setViewportSize(original);
}

interface OrgSession {
  organization: { id: string; name: string; slug: string };
}

async function registerIsolated(context: BrowserContext, orgName: string): Promise<OrgSession> {
  const api = await apiClient();
  const res = await api.post('/v1/auth/register', {
    data: {
      organizationName: orgName,
      name: 'Olga Owner',
      email: uniqueEmail('cand-acct-owner'),
      password: PASSWORD,
      locale: 'es',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const session = (await res.json()) as OrgSession;
  await context.addCookies((await api.storageState()).cookies);
  await api.dispose();
  return session;
}

interface Persona {
  id: string;
  role: 'BEHAVIORAL' | 'DEFENSE';
  language: 'es' | 'en';
}

async function publishedJob(request: APIRequestContext, orgId: string, title: string) {
  const personas = await request.get(`/api/v1/orgs/${orgId}/personas`);
  const { items } = (await personas.json()) as { items: Persona[] };
  const pick = (role: Persona['role']) =>
    items.find((p) => p.role === role && p.language === 'es')?.id ?? '';
  const res = await apiCall(request, 'post', `/v1/orgs/${orgId}/jobs`, {
    title,
    description:
      'Diseñarás y operarás la API de pagos con NestJS y PostgreSQL.\n\nTrabajarás con producto para lanzar mejoras cada semana.',
    level: 'MID',
    stack: ['TypeScript', 'NestJS', 'PostgreSQL'],
    language: 'es',
    category: 'ENGINEERING',
    template: 'API',
    behavioralPersonaId: pick('BEHAVIORAL'),
    defensePersonaId: pick('DEFENSE'),
    status: 'OPEN',
  });
  expect(res.status(), await res.text()).toBe(201);
  const jobId = ((await res.json()) as { id: string }).id;
  const pub = await apiCall(request, 'post', `/v1/orgs/${orgId}/jobs/${jobId}/publish`, {
    published: true,
  });
  expect(pub.status()).toBe(200);
  return jobId;
}

/** Link mágico de la cuenta de candidato (token en el fragmento: /candidate/verify#<token>). */
async function candidateLinkFor(request: APIRequestContext, to: string): Promise<string> {
  const pattern = /\/candidate\/verify#([A-Za-z0-9_-]{32,})/;
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const search = await request.get(`${URLS.mailpit}/api/v1/search`, {
          params: { query: `to:"${to}"` },
        });
        const { messages } = (await search.json()) as { messages: { ID: string }[] };
        const first = messages[0];
        if (first === undefined) return null;
        const message = await request.get(`${URLS.mailpit}/api/v1/message/${first.ID}`);
        const { Text, HTML } = (await message.json()) as { Text: string; HTML: string };
        const match = pattern.exec(`${Text}\n${HTML}`);
        link = match ? `/candidate/verify#${match[1] ?? ''}` : undefined;
        return link ?? null;
      },
      { timeout: 20_000, message: `candidate sign-in email for ${to}` },
    )
    .not.toBeNull();
  if (link === undefined) throw new Error('candidate sign-in link not found');
  return link;
}

const PROPOSAL = {
  name: 'Ana Aspirante',
  headline: 'Backend engineer, NestJS y PostgreSQL',
  summary:
    'Cinco años construyendo APIs de pagos en NestJS y PostgreSQL. Lideré la migración a colas con BullMQ y bajé la latencia p95 a la mitad.',
  location: 'San Salvador, El Salvador',
  phone: '+503 7000 0000',
  links: ['https://github.com/ana-aspirante', 'https://www.linkedin.com/in/ana-aspirante'],
  languages: ['Español (nativo)', 'Inglés (C1)'],
  documentLanguage: 'es',
  promptRef: 'candidate-account-profile@2',
};

test.describe('candidate accounts', () => {
  test('sign in from a job, import a CV, apply in one click, follow the status and delete the account', async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    await muteTours(page.context());
    const orgName = `Contoso ${Date.now().toString(36)}`;
    const session = await registerIsolated(page.context(), orgName);
    const orgId = session.organization.id;
    const slug = session.organization.slug;
    const title = 'Backend engineer, pagos';
    const jobId = await publishedJob(page.request, orgId, title);
    const jobPath = `/careers/${slug}/${jobId}`;

    // ---------- Entrar desde la vacante ----------
    const visitor = await browser.newContext({
      locale: 'es-ES',
      viewport: { width: 1440, height: 900 },
    });
    const v = await visitor.newPage();
    const problems = await watchProblems(v);
    await v.goto(jobPath);
    // Invitado: el formulario de siempre y un acceso discreto a la cuenta.
    await expect(v.getByRole('button', { name: t('careers.apply.submit') })).toBeVisible();
    await expect(v.getByRole('link', { name: ca('menu.signIn'), exact: true })).toBeVisible();
    await v.getByRole('link', { name: ca('apply.signInToApply') }).click();
    await v.waitForURL(/\/candidate\/sign-in\?returnTo=/);
    await expect(v.getByRole('heading', { level: 1, name: ca('signIn.title') })).toBeVisible();
    expect(await seriousViolations(v), 'sign-in').toEqual([]);

    // Capturas con Google disponible (en el E2E no hay cliente de Google: se simula la consulta).
    await v.route('**/api/v1/candidate-auth/providers', (route) =>
      route.fulfill({ json: { google: true } }),
    );
    await v.reload();
    await expect(v.getByRole('link', { name: ca('signIn.google') })).toBeVisible();
    await expect(v.getByRole('link', { name: ca('signIn.google') })).toHaveAttribute(
      'href',
      new RegExp(`^/api/v1/candidate-auth/google/start\\?locale=es&returnTo=`),
    );
    expect(await seriousViolations(v), 'sign-in with Google').toEqual([]);
    await shots(v, 'sign-in');
    await v.unroute('**/api/v1/candidate-auth/providers');

    // La casilla no es obligatoria para pedir el link (quien ya tiene cuenta no la marca): para
    // una cuenta nueva, la pantalla de canje la pide antes de crear nada.
    const email = uniqueEmail('cand-acct');
    await v.getByLabel(ca('signIn.email'), { exact: true }).fill(email);
    await v.getByRole('button', { name: ca('signIn.submit') }).click();
    await expect(v.getByRole('heading', { name: ca('signIn.sentTitle') })).toBeVisible();
    expect(await seriousViolations(v), 'sign-in sent').toEqual([]);

    const link = await candidateLinkFor(v.request, email);
    await v.goto(link);
    // El token sale de la barra al leerlo y no se canjea sin un clic (escáneres de correo).
    await expect(v.getByRole('button', { name: ca('verify.action') })).toBeVisible();
    expect(new URL(v.url()).hash).toBe('');
    // Antes del clic se ve a qué cuenta entra (enmascarada; anti login-CSRF).
    const masked = `${email[0] ?? ''}***@`;
    await expect(v.getByTestId('verify-as')).toContainText(masked);
    await expect(v.getByTestId('verify-as')).not.toContainText(email);
    await expect(v.getByRole('link', { name: ca('verify.notMeAction') })).toBeVisible();
    await expect(v.getByText(ca('verify.consentNeeded'))).toBeVisible();
    expect(await seriousViolations(v), 'verify').toEqual([]);
    await shots(v, 'verify');
    await v.getByRole('button', { name: ca('verify.action') }).click();
    await expect(v.getByText(ca('verify.consentError'))).toBeVisible();
    await v.locator('label', { hasText: ca('signIn.consent') }).click();
    await v.getByRole('button', { name: ca('verify.action') }).click();
    await v.waitForURL(`**${jobPath}`);
    // Con sesión, el primer paso del proceso ya no pide confirmar el correo.
    await expect(v.getByText(t('careers.process.steps.applyAccount.title'))).toBeVisible();

    // Con sesión: "Aplicar con mi perfil", sin CV todavía.
    const panel = v.getByTestId('account-apply');
    await expect(panel).toBeVisible();
    await expect(panel.getByText(ca('apply.cvMissing'))).toBeVisible();
    await expect(panel.getByRole('button', { name: ca('apply.submit') })).toBeDisabled();
    await expect(v.getByRole('button', { name: /menú de la cuenta/ })).toBeVisible();
    // Las cookies de sesión de candidato son httpOnly; solo la pista hm_cah es legible.
    const cookies = await visitor.cookies(URLS.web);
    expect(cookies.find((c) => c.name === 'hm_ca')?.httpOnly).toBe(true);
    expect(cookies.find((c) => c.name === 'hm_cah')?.httpOnly).toBe(false);

    // ---------- Mi perfil: importar desde CV ----------
    await panel.getByRole('link', { name: ca('apply.uploadCv') }).click();
    await v.waitForURL(/\/candidate\/profile\?returnTo=/);
    await expect(v.getByRole('heading', { level: 1, name: ca('profile.title') })).toBeVisible();
    await expect(v.getByRole('link', { name: ca('profile.backToJob') })).toHaveAttribute(
      'href',
      jobPath,
    );
    await expect(v.getByText(ca('importer.hint'))).toBeVisible();
    // El pie del área de la cuenta habla de la cuenta, no de "este proceso".
    await expect(v.getByText(t('careers.chrome.footerAccount'))).toBeVisible();
    await expect(v.getByText(t('careers.chrome.footer'))).toHaveCount(0);
    expect(await seriousViolations(v), 'profile').toEqual([]);
    await shots(v, 'profile');

    const importer = v.locator('section', {
      has: v.getByRole('heading', { name: ca('importer.title') }),
    });
    const cvFile = {
      name: 'linkedin-ana.pdf',
      mimeType: 'application/pdf',
      buffer: minimalPdf('Ana Aspirante, Backend engineer'),
    };
    // Sin IA configurada: falla de forma controlada y lo explica.
    await importer.locator('input[type=file]').setInputFiles(cvFile);
    await expect(v.getByText(ca('importer.failures.unavailable'))).toBeVisible();

    // Propuesta simulada (la API real ya probó su validación con fakes, sin gasto).
    await v.route('**/api/v1/candidate-account/import', (route) =>
      route.fulfill({ json: PROPOSAL }),
    );
    await importer.locator('input[type=file]').setInputFiles(cvFile);
    const review = v.getByTestId('import-review');
    await expect(review).toBeVisible();
    // Solo vienen marcados los campos que cambian algo (el titular estaba vacío).
    await expect(
      review.getByRole('checkbox', { name: ca('profile.fields.headline'), exact: true }),
    ).toBeChecked();
    expect(await seriousViolations(v), 'import review').toEqual([]);
    await shots(v, 'profile-import-review');
    await review
      .getByLabel(`Propuesta para ${ca('profile.fields.headline')}`)
      .fill('Backend engineer (NestJS, PostgreSQL)');
    await review.getByRole('button', { name: ca('importer.apply') }).click();
    await expect(review).toHaveCount(0);
    // Nada se guardó solo: el formulario tiene los valores y hay cambios sin guardar.
    await expect(v.getByLabel(ca('profile.fields.headline'), { exact: true })).toHaveValue(
      'Backend engineer (NestJS, PostgreSQL)',
    );
    await expect(v.getByText(ca('profile.unsaved'))).toBeVisible();
    const before = await v.request.get('/api/v1/candidate-account/profile');
    expect(((await before.json()) as { headline: string | null }).headline).toBeNull();
    // El PDF sí quedó como CV (casilla marcada por defecto porque no había CV).
    await expect(v.getByRole('button', { name: ca('cv.view') })).toBeVisible();
    await v.getByRole('button', { name: ca('profile.save') }).click();
    await expect(v.getByText(ca('profile.saved'))).toBeVisible();
    const after = await v.request.get('/api/v1/candidate-account/profile');
    expect(await after.json()).toMatchObject({
      headline: 'Backend engineer (NestJS, PostgreSQL)',
      location: PROPOSAL.location,
      links: PROPOSAL.links,
      languages: PROPOSAL.languages,
    });
    await v.unroute('**/api/v1/candidate-account/import');
    expect(await seriousViolations(v), 'profile saved').toEqual([]);

    // Cambios sin guardar: salir por la navegación de la cuenta pide confirmación.
    const nameField = v.getByLabel(ca('profile.fields.name'), { exact: true });
    const savedName = await nameField.inputValue();
    await nameField.fill(`${savedName} X`);
    await v
      .getByRole('navigation', { name: ca('shell.nav') })
      .getByRole('link', { name: ca('shell.applications') })
      .click();
    const leave = v.getByRole('dialog');
    await expect(leave.getByText(ca('profile.leaveBody'))).toBeVisible();
    await leave.getByRole('button', { name: ca('profile.leaveCancel') }).click();
    await expect(leave).toHaveCount(0);
    expect(new URL(v.url()).pathname).toBe('/candidate/profile');
    await nameField.fill(savedName);
    await expect(v.getByText(ca('profile.upToDate'))).toBeVisible();

    // ---------- Aplicar con un clic ----------
    await v.goto(jobPath);
    // Vacante en español y CV en español: se dice qué CV sale.
    await expect(panel.getByText(ca('apply.cvSends', { slot: 'CV en español' }))).toBeVisible();
    expect(await seriousViolations(v), 'one-click apply').toEqual([]);
    await shots(v, 'one-click-apply');
    await panel.getByRole('button', { name: ca('apply.submit') }).click();
    await expect(panel.getByText(t('careers.apply.errors.consent'))).toBeVisible();
    await panel.locator('label', { hasText: t('careers.apply.consent', { org: orgName }) }).click();
    await panel.getByLabel(t('careers.apply.motivation')).fill('Me encantan las APIs de pagos.');
    await panel.getByRole('button', { name: ca('apply.submit') }).click();
    await expect(v.getByRole('heading', { name: ca('apply.sentTitle') })).toBeVisible();
    expect(await seriousViolations(v), 'one-click sent').toEqual([]);
    await shots(v, 'one-click-apply-sent');

    // La empresa la ve al instante (sin confirmación por correo).
    const inbox = await page.request.get(`/api/v1/orgs/${orgId}/applications`);
    const { items } = (await inbox.json()) as { items: { id: string; email: string }[] };
    expect(items.map((item) => item.email)).toEqual([email]);

    // ---------- Mis aplicaciones ----------
    await v.goto('/candidate/applications');
    await expect(v.getByRole('heading', { level: 2, name: title })).toBeVisible();
    await expect(v.getByText(ca('applications.status.SUBMITTED'), { exact: true })).toBeVisible();
    const reviewed = await apiCall(
      page.request,
      'post',
      `/v1/orgs/${orgId}/applications/${items[0]?.id ?? ''}/review`,
    );
    expect(reviewed.status()).toBe(200);
    await v.reload();
    await expect(v.getByText(ca('applications.status.IN_REVIEW'), { exact: true })).toBeVisible();
    expect(await seriousViolations(v), 'applications').toEqual([]);
    await shots(v, 'applications');

    // Invitada: puede pedir un link nuevo de entrevista a su correo verificado.
    const invited = await apiCall(
      page.request,
      'post',
      `/v1/orgs/${orgId}/applications/${items[0]?.id ?? ''}/invite`,
    );
    expect(invited.status(), await invited.text()).toBe(201);
    await v.reload();
    await expect(v.getByText(ca('applications.status.INVITED'), { exact: true })).toBeVisible();
    await v.getByRole('button', { name: ca('applications.resend') }).click();
    await expect(v.getByText(ca('applications.resent'))).toBeVisible();
    expect(await seriousViolations(v), 'applications invited').toEqual([]);
    await shots(v, 'applications-invited');

    // Directo a la entrevista desde la cuenta, sin abrir el correo (misma sesión hm_cs del link).
    await expect(v.getByText(ca('applications.interviewReady'))).toBeVisible();
    await v.getByRole('button', { name: ca('applications.goToInterview') }).click();
    await v.waitForURL(/\/i$/);
    await expect(
      v.getByText(t('candidate.welcome.lede', { organization: orgName, job: title })),
    ).toBeVisible();
    expect(await seriousViolations(v), 'interview from account').toEqual([]);

    // La política de datos cubre la cuenta (la casilla enlaza a esta sección).
    await v.goto('/privacy#candidate-account');
    await expect(v.getByRole('heading', { name: t('privacy.account.title') })).toBeVisible();
    expect(await seriousViolations(v), 'privacy').toEqual([]);

    // ---------- Aislamiento entre reinos ----------
    expect((await v.request.get(`/api/v1/orgs/${orgId}/applications`)).status()).toBe(401);
    expect((await page.request.get('/api/v1/candidate-account/profile')).status()).toBe(401);
    await page.goto('/candidate/profile');
    await page.waitForURL(/\/candidate\/sign-in\?returnTo=%2Fcandidate%2Fprofile/);

    // ---------- Borrar la cuenta ----------
    await v.goto('/candidate/profile');
    await v.getByRole('button', { name: ca('privacy.delete') }).click();
    const dialog = v.getByRole('dialog');
    await expect(dialog.getByText(ca('privacy.deleteBody2'))).toBeVisible();
    expect(await seriousViolations(v), 'delete dialog').toEqual([]);
    await dialog.getByLabel(ca('privacy.deleteConfirmLabel')).fill('otra@persona.test');
    await dialog.getByRole('button', { name: ca('privacy.deleteConfirm') }).click();
    await expect(dialog.getByText(ca('privacy.deleteMismatch'))).toBeVisible();
    await dialog.getByLabel(ca('privacy.deleteConfirmLabel')).fill(email);
    await dialog.getByRole('button', { name: ca('privacy.deleteConfirm') }).click();
    await v.waitForURL(/\/candidate\/sign-in\?deleted=1$/);
    await expect(v.getByText(ca('signIn.deleted'))).toBeVisible();
    expect((await v.request.get('/api/v1/candidate-auth/me')).status()).toBe(401);
    // La aplicación ya enviada sigue en la empresa (sus reglas de retención).
    const kept = await page.request.get(`/api/v1/orgs/${orgId}/applications`);
    expect(((await kept.json()) as { items: unknown[] }).items).toHaveLength(1);

    // Solo los fallos esperados: la importación sin IA (503) y /me sin sesión tras borrar (401).
    expect(
      problems.console.filter(
        (line) => !line.includes('status of 503') && !line.includes('status of 401'),
      ),
      'console errors',
    ).toEqual([]);
    expect(await cspViolations(v), 'CSP violations').toEqual([]);
    await visitor.close();
  });
});
