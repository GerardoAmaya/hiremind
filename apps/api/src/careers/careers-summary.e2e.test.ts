import {
  type CareersSettings,
  type CareersSitemapPage,
  type Job,
  type JobPatch,
  type PublicCareersPage,
  type PublicJobDetail,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createJob } from '../test/hiring-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';

/**
 * Resumen público de las filas de careers (fase A2): modo del proceso, salario solo con
 * "mostrar salario" y resumen de beneficios. El salario sin publicar nunca sale en la lista (que
 * también alimenta el insertable) ni en el sitemap; la lista de una empresa nunca trae vacantes ni
 * beneficios de otra, ni de sus propias vacantes sin publicar o cerradas.
 */

const TECHNICAL_QUESTIONS = [
  '¿Cómo diseñarías la paginación de un endpoint con millones de filas?',
  '¿Cómo aislarías los datos de cada empresa en una base compartida?',
  '¿Qué estrategia de reintentos usarías al llamar a un proveedor externo?',
  '¿Cómo detectarías y corregirías una consulta lenta en producción?',
  '¿Cómo versionarías una API pública sin romper a los clientes?',
].map((text) => ({ text, expectedPoints: null }));

// Montos únicos: si aparecen en un JSON público, se filtró un salario oculto.
/**
 * Un monto como número suelto (no dentro de un UUID ni de una fecha): un id al azar puede traer
 * los mismos dígitos y `toContain` fallaba de vez en cuando sin que hubiera fuga.
 */
const amountPattern = (amount: number) =>
  new RegExp(`(?<![0-9a-fA-F-])${String(amount)}(?![0-9a-fA-F-])`);

const HIDDEN_SALARY = { min: 7313, max: 8429, currency: 'USD', period: 'MONTH' } as const;
const SHOWN_SALARY = { min: 2400, max: 3200, currency: 'USD', period: 'MONTH' } as const;

const POSTING = {
  workplaceType: 'REMOTE',
  employmentType: 'FULL_TIME',
  location: { country: 'SV', city: 'San Salvador' },
} satisfies JobPatch;

describe('careers public summary fields: process, opted-in salary, benefits (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let other: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let otherOrgId: string;
  let slug: string;
  let otherSlug: string;
  let anon: HttpClient;
  let hidden: Job;
  let shown: Job;
  let technical: Job;

  const publish = (client: HttpClient, org: string, jobId: string, published = true) =>
    client.post(`/v1/orgs/${org}/jobs/${jobId}/publish`, { published });
  const listRaw = async (s: string) => (await anon.get(`/v1/careers/${s}`)).text();
  const list = async (s: string) => JSON.parse(await listRaw(s)) as PublicCareersPage;
  const sitemapRaw = async () => (await anon.get('/v1/careers-sitemap')).text();

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Summary Org');
    other = await registerOrg(t.baseUrl, 'Summary Other');
    orgId = owner.session.organization.id;
    otherOrgId = other.session.organization.id;
    anon = new HttpClient(t.baseUrl);
    const settingsOf = async (client: HttpClient, id: string) =>
      ((await (await client.get(`/v1/orgs/${id}/careers`)).json()) as CareersSettings).slug;
    slug = await settingsOf(owner.client, orgId);
    otherSlug = await settingsOf(other.client, otherOrgId);

    // Salario guardado pero NO publicado: nunca debe salir.
    hidden = await createJob(owner.client, orgId, {
      title: 'Hidden salary role',
      ...POSTING,
      salary: HIDDEN_SALARY,
      showSalary: false,
      benefits: [' Seguro médico ', 'Horario flexible'],
    });
    shown = await createJob(owner.client, orgId, {
      title: 'Shown salary role',
      ...POSTING,
      salary: SHOWN_SALARY,
      showSalary: true,
      benefits: ['seguro médico', 'Bono anual'],
    });
    technical = await createJob(owner.client, orgId, {
      title: 'Technical role',
      benefits: ['SEGURO   MÉDICO'],
      evaluationMode: 'TECHNICAL_INTERVIEW',
      technicalInterviewQuestions: TECHNICAL_QUESTIONS,
    });
    for (const job of [hidden, shown, technical]) {
      expect((await publish(owner.client, orgId, job.id)).status).toBe(200);
    }
  });

  afterAll(async () => {
    await t.close();
  });

  describe('salary opt-in (leak tests)', () => {
    it('the list returns the salary only for the job that opted in', async () => {
      const raw = await listRaw(slug);
      const page = JSON.parse(raw) as PublicCareersPage;
      const byId = new Map(page.jobs.map((job) => [job.id, job]));
      expect(byId.get(hidden.id)?.salary).toBeNull();
      expect(byId.get(technical.id)?.salary).toBeNull();
      expect(byId.get(shown.id)?.salary).toEqual(SHOWN_SALARY);
      for (const amount of [HIDDEN_SALARY.min, HIDDEN_SALARY.max]) {
        expect(raw).not.toMatch(amountPattern(amount));
      }
      // Ni la bandera interna ni las columnas planas salen.
      expect(raw).not.toContain('showSalary');
      expect(raw).not.toContain('salaryMin');
    });

    it('the detail applies the same salary rule as the list (the embed renders the list)', async () => {
      // El insertable (/careers/<slug>/embed) se pinta con esta misma respuesta de la lista.
      const page = await list(slug);
      for (const job of page.jobs) {
        const detail = (await (
          await anon.get(`/v1/careers/${slug}/jobs/${job.id}`)
        ).json()) as PublicJobDetail;
        expect(detail.job.salary, job.title).toEqual(job.salary);
      }
    });

    it('turning the opt-in off removes the salary from the list at once', async () => {
      await owner.client.patch(`/v1/orgs/${orgId}/jobs/${shown.id}`, { showSalary: false });
      const raw = await listRaw(slug);
      expect(raw).not.toMatch(amountPattern(SHOWN_SALARY.max));
      const page = JSON.parse(raw) as PublicCareersPage;
      expect(page.jobs.every((job) => job.salary === null)).toBe(true);
      await owner.client.patch(`/v1/orgs/${orgId}/jobs/${shown.id}`, { showSalary: true });
      expect((await list(slug)).jobs.find((job) => job.id === shown.id)?.salary).toEqual(
        SHOWN_SALARY,
      );
    });

    it('the sitemap never carries a salary (opted in or not)', async () => {
      const raw = await sitemapRaw();
      const sitemap = JSON.parse(raw) as CareersSitemapPage;
      expect(sitemap.jobs.map((job) => job.jobId)).toEqual(
        expect.arrayContaining([hidden.id, shown.id]),
      );
      expect(raw).not.toContain('salary');
      for (const amount of [HIDDEN_SALARY.min, HIDDEN_SALARY.max, SHOWN_SALARY.max]) {
        expect(raw).not.toMatch(amountPattern(amount));
      }
    });
  });

  describe('process mode', () => {
    it('each row says which mode follows the voice interview', async () => {
      const page = await list(slug);
      const byId = new Map(page.jobs.map((job) => [job.id, job.process]));
      expect(byId.get(hidden.id)).toBe('CHALLENGE');
      expect(byId.get(technical.id)).toBe('TECHNICAL_INTERVIEW');
    });
  });

  describe('benefits summary', () => {
    it('normalizes case and spaces, keeps the first casing seen and counts jobs', async () => {
      const page = await list(slug);
      // La lista va de más reciente a menos: la primera forma vista es la de la vacante más nueva.
      const seguro = page.benefitsSummary.find(
        (item) => item.label.toLowerCase().replace(/\s+/g, ' ') === 'seguro médico',
      );
      expect(seguro?.count).toBe(3);
      expect(page.benefitsSummary.filter((item) => /seguro/i.test(item.label))).toHaveLength(1);
      expect(page.benefitsSummary[0]?.label).toBe(seguro?.label);
      expect(page.benefitsSummary.map((item) => item.label)).toEqual(
        expect.arrayContaining(['Horario flexible', 'Bono anual']),
      );
      expect(page.benefitsSummary.length).toBeLessThanOrEqual(9);
    });
  });

  describe('anti-BOLA on the list', () => {
    it('slug A never lists jobs or benefits of org B, nor its own unpublished or closed jobs', async () => {
      const foreignPublic = await createJob(other.client, otherOrgId, {
        title: 'Foreign public role',
        salary: HIDDEN_SALARY,
        showSalary: true,
        benefits: ['Beneficio ajeno público'],
      });
      await publish(other.client, otherOrgId, foreignPublic.id);
      const foreignDraft = await createJob(other.client, otherOrgId, {
        title: 'Foreign draft role',
        benefits: ['Beneficio ajeno borrador'],
      });
      const foreignClosed = await createJob(other.client, otherOrgId, {
        title: 'Foreign closed role',
        benefits: ['Beneficio ajeno cerrado'],
      });
      await publish(other.client, otherOrgId, foreignClosed.id);
      await other.client.patch(`/v1/orgs/${otherOrgId}/jobs/${foreignClosed.id}`, {
        status: 'CLOSED',
      });
      const ownDraft = await createJob(owner.client, orgId, {
        title: 'Own draft role',
        salary: SHOWN_SALARY,
        showSalary: true,
        benefits: ['Beneficio propio borrador'],
      });
      const ownClosed = await createJob(owner.client, orgId, {
        title: 'Own closed role',
        benefits: ['Beneficio propio cerrado'],
      });
      await publish(owner.client, orgId, ownClosed.id);
      await owner.client.patch(`/v1/orgs/${orgId}/jobs/${ownClosed.id}`, { status: 'CLOSED' });

      const raw = await listRaw(slug);
      for (const leaked of [
        foreignPublic.id,
        foreignDraft.id,
        foreignClosed.id,
        ownDraft.id,
        ownClosed.id,
        'Foreign',
        'Own draft',
        'Own closed',
        'Beneficio ajeno',
        'Beneficio propio',
        String(HIDDEN_SALARY.max),
      ]) {
        expect(raw, leaked).not.toContain(leaked);
      }
      // La lista de B sí trae su vacante pública (con su salario publicado), y nada de A.
      const otherPage = await list(otherSlug);
      expect(otherPage.jobs.map((job) => job.id)).toEqual([foreignPublic.id]);
      expect(otherPage.benefitsSummary).toEqual([{ label: 'Beneficio ajeno público', count: 1 }]);
      expect(JSON.stringify(otherPage)).not.toContain(shown.id);
    });
  });

  describe('payload budget', () => {
    it('9 jobs add at most 3 KB compared with the payload without the A2 fields', async () => {
      const budget = await registerOrg(t.baseUrl, 'Summary Budget');
      const id = budget.session.organization.id;
      const s = (
        (await (await budget.client.get(`/v1/orgs/${id}/careers`)).json()) as CareersSettings
      ).slug;
      for (let i = 0; i < 9; i += 1) {
        const job = await createJob(budget.client, id, {
          title: `Budget role ${String(i)}`,
          ...POSTING,
          salary: { min: 1000 + i * 100, max: 2000 + i * 100, currency: 'USD', period: 'MONTH' },
          showSalary: true,
          // Beneficios largos y distintos: el peor caso del resumen (llega al tope de 9).
          benefits: [
            `Seguro médico privado para toda la familia ${String(i)}`,
            `Presupuesto anual de formación y conferencias ${String(i)}`,
          ],
        });
        await publish(budget.client, id, job.id);
      }
      const raw = await listRaw(s);
      const page = JSON.parse(raw) as PublicCareersPage;
      expect(page.jobs).toHaveLength(9);
      expect(page.benefitsSummary).toHaveLength(9);
      // "Hoy": la misma respuesta sin los campos nuevos.
      const today = {
        organization: page.organization,
        jobs: page.jobs.map((job) => {
          const rest: Partial<typeof job> = { ...job };
          delete rest.process;
          delete rest.salary;
          return rest;
        }),
        totalJobs: page.totalJobs,
      };
      const added = Buffer.byteLength(raw) - Buffer.byteLength(JSON.stringify(today));
      expect(added).toBeGreaterThan(0);
      expect(added).toBeLessThanOrEqual(3 * 1024);
    });
  });
});
