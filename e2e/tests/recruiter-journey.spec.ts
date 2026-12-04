import { expect, test } from '@playwright/test';
import { magicLinkFor, msg, muteTours, PASSWORD, uniqueEmail } from '../support/helpers.js';
import {
  createJob,
  enterAsCandidateAndConsent,
  generateAndPublishChallenge,
  inviteCandidate,
  uploadCandidate,
} from '../support/recruiter.js';
import { technicalInterviewJourney } from '../support/technical-journey.js';

const t = (key: string, values?: Record<string, string>) => msg('es', key, values);

/**
 * Journey 2 · reclutador de punta a punta, sin gastar IA: registra su empresa, crea una vacante de
 * ingeniería (plantilla API), genera el reto en modo fixture, lo valida en el runner (doble E2E),
 * lo publica, sube un candidato e invita por correo. El candidato abre el magic link desde Mailpit
 * y acepta el consentimiento; se detiene donde haría falta Gemini Live real. Después, en la misma
 * empresa, recorre el modo entrevista técnica (support/technical-journey.ts).
 */
test('recruiter registers, publishes a validated challenge and invites; candidate consents', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await muteTours(page.context());
  const organization = `Acme QA ${Date.now().toString(36)}`;
  const candidateName = 'Valeria Prueba';
  const candidateEmail = uniqueEmail('candidate');

  // Registro por la interfaz: la empresa nueva y su OWNER.
  await page.goto('/register');
  await page.getByRole('textbox', { name: t('register.organizationName') }).fill(organization);
  await page.getByRole('textbox', { name: t('register.name') }).fill('Rita Reclutadora');
  await page.getByRole('textbox', { name: t('register.email') }).fill(uniqueEmail('owner'));
  await page.getByRole('textbox', { name: t('register.password') }).fill(PASSWORD);
  await page.getByRole('button', { name: t('register.submit') }).click();
  await page.waitForURL('**/app');
  await expect(page.getByText(organization).first()).toBeVisible();

  const jobTitle = 'Backend Engineer E2E';
  const jobId = await createJob(page, {
    title: jobTitle,
    category: 'ENGINEERING',
    description: 'API de pagos en NestJS y PostgreSQL, con foco en confiabilidad.',
    stack: 'TypeScript, NestJS, PostgreSQL',
  });
  const panel = await generateAndPublishChallenge(page);
  // El reclutador ve los nombres de los tests ocultos, nunca su código.
  await expect(panel.getByText(t('jobChallenge.review.hiddenTests')).first()).toBeVisible();

  await uploadCandidate(page, { name: candidateName, email: candidateEmail });
  await inviteCandidate(page, { jobId, jobTitle, candidateName });

  // El candidato entra desde el correo, en su propio navegador (sin la sesión del reclutador).
  const link = await magicLinkFor(page.request, candidateEmail);
  const candidateContext = await browser.newContext({ locale: 'es-ES' });
  const candidate = await candidateContext.newPage();
  await enterAsCandidateAndConsent(candidate, link, { candidateName, organization });
  // La ronda por voz pide micrófono y Gemini Live: el E2E se detiene en su puerta.
  await expect(
    candidate.getByText(t('candidate.home.rounds.behavioral.title')).first(),
  ).toBeVisible();

  await candidateContext.close();

  // Misma empresa, modo TECHNICAL_INTERVIEW: preguntas fijas, voz y evaluación por pregunta.
  await test.step('technical interview mode', () =>
    technicalInterviewJourney(page, browser, organization));
});
