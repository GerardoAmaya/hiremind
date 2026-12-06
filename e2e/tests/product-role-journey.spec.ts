import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { REPO_ROOT } from '../support/env.js';
import {
  apiCall,
  completeBehavioralRound,
  magicLinkFor,
  msg,
  muteTours,
  registerOrg,
  uniqueEmail,
} from '../support/helpers.js';
import {
  createJob,
  enterAsCandidateAndConsent,
  generateAndPublishChallenge,
  inviteCandidate,
  uploadCandidate,
} from '../support/recruiter.js';

const t = (key: string, values?: Record<string, string>) => msg('es', key, values);

/** Solución de candidato del caso de muestra (demo-solutions), válida contra el esquema. */
const PRODUCT_SOLUTION: unknown = JSON.parse(
  readFileSync(resolve(REPO_ROOT, 'demo-solutions/product-cafe-altura/deliverable.json'), 'utf8'),
);

/**
 * Journey 3 · un puesto más allá del código (Product owner, reto DELIVERABLE) sin gastar IA: el caso
 * sale del fixture, la ronda conductual la cierra un gateway de voz simulado (mismo contrato
 * interno firmado que apps/voice), el candidato trabaja y entrega su plan en la plataforma y la
 * calificación con rúbrica corre en modo fixture hasta verse en la ficha del reclutador.
 */
test('product owner: fixture case, deliverable submitted and graded', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await muteTours(page.context());
  const organization = `Café Labs ${Date.now().toString(36)}`;
  const session = await registerOrg(page.request, {
    organizationName: organization,
    name: 'Paula Producto',
    email: uniqueEmail('po-owner'),
  });

  const jobTitle = 'Product Owner E2E';
  const jobId = await createJob(page, {
    title: jobTitle,
    category: 'PRODUCT',
    description:
      'Prioriza el backlog de pre-pedidos con métricas reales y restricciones de negocio.',
    stack: 'Discovery, Analytics',
  });
  await generateAndPublishChallenge(page);

  const candidateName = 'Mateo Producto';
  const candidateEmail = uniqueEmail('po-candidate');
  await uploadCandidate(page, { name: candidateName, email: candidateEmail });
  await inviteCandidate(page, { jobId, jobTitle, candidateName });

  const link = await magicLinkFor(page.request, candidateEmail);
  const candidateContext = await browser.newContext({ locale: 'es-ES' });
  const candidate = await candidateContext.newPage();
  await enterAsCandidateAndConsent(candidate, link, { candidateName, organization });

  // Ronda conductual cerrada por el gateway simulado: el caso se desbloquea.
  await completeBehavioralRound(candidate);
  await candidate.reload();
  // Con el reto publicado, el inicio ya ofrece el botón: el candidato llega al caso desde ahí.
  await expect(
    candidate.getByRole('heading', { name: t('candidate.home.title.challenge') }),
  ).toBeVisible();

  await candidate.getByRole('link', { name: t('candidate.home.challengeCta') }).click();
  await candidate.waitForURL('**/i/deliverable');
  await expect(
    candidate.getByRole('heading', { name: t('deliverable.ready.title') }),
  ).toBeVisible();
  await candidate.getByRole('button', { name: t('deliverable.ready.start') }).click();
  await candidate
    .getByRole('dialog')
    .getByRole('button', { name: t('deliverable.ready.confirm.confirm') })
    .click();
  await expect(candidate.getByText(t('deliverable.progress.label')).first()).toBeVisible();

  // El editor guarda solo cada pocos segundos (PUT /draft): se guarda la solución de muestra con
  // la misma ruta y se recarga, como si el candidato la hubiera escrito.
  const saved = await apiCall(
    candidate.request,
    'put',
    '/v1/candidate/deliverable/draft',
    PRODUCT_SOLUTION,
  );
  expect(saved.status(), await saved.text()).toBe(200);
  await candidate.reload();
  await expect(
    candidate.getByRole('textbox', { name: t('deliverable.fields.mvp') }),
  ).not.toHaveValue('');

  await candidate
    .getByRole('button', { name: t('deliverable.progress.submit'), exact: true })
    .click();
  await candidate
    .getByRole('dialog')
    .getByRole('button', { name: t('deliverable.progress.confirm.confirm') })
    .click();
  await expect(
    candidate.getByRole('heading', { name: t('deliverable.submitted.title') }),
  ).toBeVisible();
  await candidateContext.close();

  // El reclutador ve la calificación con rúbrica (fixture) en la ficha de la entrevista.
  const list = await page.request.get(`/api/v1/orgs/${session.organization.id}/interviews`);
  expect(list.status()).toBe(200);
  const body = (await list.json()) as { items?: { id: string }[] } | { id: string }[];
  const items = Array.isArray(body) ? body : (body.items ?? []);
  const interviewId = items[0]?.id;
  expect(interviewId).toBeDefined();
  await page.goto(`/app/interviews/${interviewId ?? ''}`);
  const grade = page.getByRole('region', { name: t('grade.title') });
  await expect(grade).toBeVisible();
  await expect(grade.getByText(t('grade.status.READY')).first()).toBeVisible({ timeout: 45_000 });
});
