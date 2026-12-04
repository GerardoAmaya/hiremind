import { expect, type Browser, type Page } from '@playwright/test';
import {
  completeBehavioralRound,
  completeTechnicalRound,
  magicLinkFor,
  msg,
  seriousViolations,
  snapshot,
  uniqueEmail,
} from '../support/helpers.js';
import {
  enterAsCandidateAndConsent,
  inviteCandidate,
  uploadCandidate,
} from '../support/recruiter.js';

const t = (key: string, values?: Record<string, string>) => msg('es', key, values);

const QUESTIONS = [
  '¿Cómo garantizarías que un pago no se cobre dos veces?',
  '¿Qué harías si una consulta crítica empieza a tardar diez veces más?',
  '¿Cómo versionarías una API pública sin romper a los clientes?',
  '¿Qué estrategia de caché usarías para el catálogo de reservas?',
  '¿Cómo diseñarías los reintentos de un webhook externo?',
];

/**
 * Modo TECHNICAL_INTERVIEW sin gastar IA (paso del journey del reclutador, en su misma empresa):
 * crea la vacante eligiendo "Entrevista técnica" y escribe 5 preguntas en el asistente; el candidato
 * pasa la conductual y la entrevista técnica (gateway de voz simulado, mismo contrato interno
 * firmado que apps/voice) y la evaluación por pregunta (fixture) llega a la ficha del reclutador.
 * Sin reto ni defensa. Revisa accesibilidad (axe) en cada pantalla nueva.
 */
export async function technicalInterviewJourney(
  page: Page,
  browser: Browser,
  organization: string,
): Promise<void> {
  // 1 · Datos del puesto.
  const jobTitle = 'Backend con entrevista técnica';
  await page.goto('/app/jobs/new');
  await page.getByRole('textbox', { name: t('jobWizard.data.title') }).fill(jobTitle);
  await page
    .getByRole('textbox', { name: t('jobWizard.data.description'), exact: true })
    .fill('Diseña y opera las APIs de reservas para miles de usuarios concurrentes.');
  await page.getByRole('textbox', { name: t('jobWizard.data.stack') }).fill('Node.js, PostgreSQL');
  const next = page.getByRole('button', { name: new RegExp(t('jobWizard.next')) });
  await next.click();

  // 2 · Evaluación técnica: modo entrevista técnica y 5 preguntas escritas a mano.
  await expect(page.getByRole('heading', { name: t('jobWizard.titles.evaluation') })).toBeVisible();
  await page
    .getByText(t('jobWizard.mode.options.TECHNICAL_INTERVIEW.label'), { exact: true })
    .click();
  // Sin preguntas no se avanza: el editor explica el mínimo.
  await next.click();
  await expect(
    page.getByText(t('jobWizard.technical.errors.count', { min: '5', max: '8' })),
  ).toBeVisible();
  for (const [i, text] of QUESTIONS.entries()) {
    await page.getByRole('button', { name: `+ ${t('jobWizard.technical.add')}` }).click();
    const box = page.getByRole('textbox', {
      name: t('jobWizard.technical.question', { n: String(i + 1) }),
    });
    await expect(box).toBeFocused();
    await box.fill(text);
  }
  await page
    .getByRole('textbox', { name: t('jobWizard.technical.expectedPoints') })
    .first()
    .fill('Claves de idempotencia, restricción única y reintentos seguros.');
  await snapshot(page, 'ti-01-wizard-evaluation');
  expect(await seriousViolations(page), 'wizard technical interview step').toEqual([]);
  await next.click();

  // 3 · Pesos conductual + técnica (30 / 70 por defecto).
  await expect(
    page.getByRole('heading', { name: t('jobWizard.titles.roundsTechnical') }),
  ).toBeVisible();
  await expect(
    page.getByRole('spinbutton', { name: t('jobWizard.technicalWeights.parts.technical') }),
  ).toHaveValue('70');
  await snapshot(page, 'ti-02-wizard-weights');
  await next.click();

  // 4 · Entrevistadores: la persona de defensa hace la entrevista técnica.
  await expect(
    page.getByRole('heading', { name: t('jobWizard.titles.interviewers') }),
  ).toBeVisible();
  for (const group of ['jobWizard.personas.behavioral', 'jobWizard.personas.technical']) {
    await page
      .getByRole('group', { name: t(group) })
      .locator('label')
      .first()
      .click();
  }
  await page.getByRole('button', { name: t('jobWizard.publish') }).click();
  await page.waitForURL(/\/app\/jobs\/[0-9a-f-]{36}$/);
  const jobId = page.url().split('/').at(-1) ?? '';
  await expect(
    page.getByRole('heading', { name: t('jobDetail.technical.title', { n: '5' }) }),
  ).toBeVisible();
  await expect(page.getByText(QUESTIONS[0] ?? '')).toBeVisible();
  await snapshot(page, 'ti-03-job-detail');
  expect(await seriousViolations(page), 'job detail (technical interview)').toEqual([]);

  // Candidato: conductual y luego la entrevista técnica (sin reto ni defensa).
  const candidateName = 'Valeria Técnica';
  const candidateEmail = uniqueEmail('ti-candidate');
  await uploadCandidate(page, { name: candidateName, email: candidateEmail });
  await inviteCandidate(page, { jobId, jobTitle, candidateName });

  const link = await magicLinkFor(page.request, candidateEmail);
  const candidateContext = await browser.newContext({ locale: 'es-ES' });
  const candidate = await candidateContext.newPage();
  await enterAsCandidateAndConsent(candidate, link, { candidateName, organization });
  await expect(candidate.getByText(t('candidate.home.rounds.technical.title'))).toBeVisible();
  await expect(candidate.getByText(t('candidate.home.rounds.defense.title'))).toHaveCount(0);

  await completeBehavioralRound(candidate);
  await candidate.reload();
  await expect(
    candidate.getByRole('heading', { name: t('candidate.home.title.technical') }),
  ).toBeVisible();
  await snapshot(candidate, 'ti-04-candidate-home');
  await candidate.getByRole('link', { name: t('candidate.home.technicalCta') }).click();
  await candidate.waitForURL('**/i/technical');
  await expect(
    candidate.getByRole('heading', { name: t('technicalRoom.briefing.title', { minutes: '25' }) }),
  ).toBeVisible();
  await snapshot(candidate, 'ti-05-technical-room');
  expect(await seriousViolations(candidate), 'technical room briefing').toEqual([]);

  // La entrevista sale de la sesión del candidato (nunca de la URL).
  const current = await candidate.request.get('/api/v1/candidate/interview');
  expect(current.status()).toBe(200);
  const { interviewId } = (await current.json()) as { interviewId: string };
  await completeTechnicalRound(candidate);
  await candidateContext.close();

  // Reclutador: evaluación por pregunta (fixture) e informe con las partes conductual y técnica.
  await page.goto(`/app/interviews/${interviewId}`);
  await expect(
    page.getByRole('link', { name: new RegExp(t('interviewDetail.sectionTechnical')) }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: new RegExp(t('interviewDetail.sectionDefense')) }),
  ).toHaveCount(0);
  const technical = page.getByRole('region', { name: t('interviewDetail.techInterview.title') });
  await expect(technical.getByText(t('interviewDetail.techInterview.score'))).toBeVisible({
    timeout: 45_000,
  });
  await expect(
    technical.getByRole('list', { name: t('interviewDetail.techInterview.questions') }),
  ).toBeVisible();
  await snapshot(page, 'ti-06-interview-detail');
  expect(await seriousViolations(page), 'interview detail (technical interview)').toEqual([]);
}
