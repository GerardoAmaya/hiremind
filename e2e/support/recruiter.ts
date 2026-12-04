import { expect, type Locator, type Page } from '@playwright/test';
import { minimalPdf, msg } from './helpers.js';

/** Pasos de la consola del reclutador, por la interfaz (en español, el idioma por defecto). */

const t = (key: string, values?: Record<string, string>) => msg('es', key, values);

/** Elige la opción de un `<select>` cuyo texto contiene `text`. */
async function selectByText(select: Locator, text: string): Promise<void> {
  const value = await select
    .locator('option')
    .filter({ hasText: text })
    .first()
    .getAttribute('value');
  if (value === null) throw new Error(`option ${text} not found`);
  await select.selectOption(value);
}

export type Category = 'ENGINEERING' | 'PRODUCT';

/** Asistente de vacante en 4 pasos; publica la vacante y devuelve su id. */
export async function createJob(
  page: Page,
  input: { title: string; category: Category; description: string; stack: string },
): Promise<string> {
  await page.goto('/app/jobs/new');
  await expect(page.getByRole('heading', { name: t('jobWizard.titles.data') })).toBeVisible();
  // Las opciones son radios visualmente ocultos: se elige por su etiqueta.
  await page
    .getByRole('group', { name: t('jobWizard.category.legend') })
    .getByText(t(`jobWizard.category.items.${input.category}.label`), { exact: true })
    .click();
  await page.getByRole('textbox', { name: t('jobWizard.data.title') }).fill(input.title);
  await page
    .getByRole('textbox', { name: t('jobWizard.data.description'), exact: true })
    .fill(input.description);
  await page.getByRole('textbox', { name: t('jobWizard.data.stack') }).fill(input.stack);

  const next = page.getByRole('button', { name: new RegExp(t('jobWizard.next')) });
  await next.click();
  // Paso 2: evaluación técnica (el reto es el modo por defecto).
  await expect(page.getByRole('heading', { name: t('jobWizard.titles.evaluation') })).toBeVisible();
  await next.click();
  await expect(page.getByRole('heading', { name: t('jobWizard.titles.rounds') })).toBeVisible();
  await next.click();
  await expect(
    page.getByRole('heading', { name: t('jobWizard.titles.interviewers') }),
  ).toBeVisible();
  for (const group of ['jobWizard.personas.behavioral', 'jobWizard.personas.defense']) {
    await page
      .getByRole('group', { name: t(group) })
      .locator('label')
      .first()
      .click();
  }
  await page.getByRole('button', { name: t('jobWizard.publish') }).click();
  await page.waitForURL(/\/app\/jobs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: input.title })).toBeVisible();
  return page.url().split('/').at(-1) ?? '';
}

/** Genera el reto (modo fixture), espera la validación y lo publica. */
export async function generateAndPublishChallenge(page: Page): Promise<Locator> {
  const panel = page.getByRole('region', { name: t('jobChallenge.title') });
  await panel.getByRole('button', { name: t('jobChallenge.generate') }).click();
  await expect(panel.getByText(t('jobChallenge.status.READY_FOR_REVIEW'))).toBeVisible({
    timeout: 45_000,
  });
  await panel.getByRole('button', { name: t('jobChallenge.publish') }).click();
  // Confirmación explícita: una vez publicado ya no se puede regenerar.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Publicar$/ })
    .click();
  await expect(panel.getByText(t('jobChallenge.published.body'))).toBeVisible();
  return panel;
}

/** Sube un candidato con un CV en PDF. */
export async function uploadCandidate(
  page: Page,
  input: { name: string; email: string },
): Promise<void> {
  await page.goto('/app/candidates/new');
  await page.getByRole('textbox', { name: t('candidateUpload.name') }).fill(input.name);
  await page.getByRole('textbox', { name: t('candidateUpload.email') }).fill(input.email);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'cv.pdf',
    mimeType: 'application/pdf',
    buffer: minimalPdf(`${input.name} CV`),
  });
  await page.getByRole('button', { name: t('candidateUpload.submit') }).click();
  await page.waitForURL(/\/app\/candidates\/[0-9a-f-]{36}$/);
}

/** Invita al candidato a la vacante (el magic link sale por correo a Mailpit). */
export async function inviteCandidate(
  page: Page,
  input: { jobId: string; jobTitle: string; candidateName: string },
): Promise<void> {
  await page.goto(`/app/interviews/new?jobId=${input.jobId}`);
  const job = page.getByLabel(t('inviteInterview.job'), { exact: true });
  await expect(job).toBeVisible();
  await selectByText(job, input.jobTitle);
  await selectByText(
    page.getByLabel(t('inviteInterview.candidate'), { exact: true }),
    input.candidateName,
  );
  await page.getByRole('button', { name: t('inviteInterview.submit') }).click();
  await expect(page.getByText(t('inviteInterview.sentLabel'))).toBeVisible();
}

/** Abre el magic link como candidato y acepta el consentimiento. */
export async function enterAsCandidateAndConsent(
  page: Page,
  link: string,
  input: { candidateName: string; organization: string },
): Promise<void> {
  await page.goto(link);
  // El cliente canjea el token y lo borra de la URL (nunca queda en el historial).
  await page.waitForURL((url) => url.pathname === '/i');
  await expect(
    page.getByRole('heading', {
      name: t('candidate.welcome.title', { name: input.candidateName }),
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: t('candidate.welcome.continue') }).click();

  await expect(page.getByRole('heading', { name: t('candidate.consent.title') })).toBeVisible();
  await page
    .getByText(t('candidate.consent.checkbox', { organization: input.organization }))
    .click();
  await page.getByRole('button', { name: t('candidate.consent.submit') }).click();
  await expect(page.getByRole('heading', { name: t('candidate.home.title.start') })).toBeVisible();
}
