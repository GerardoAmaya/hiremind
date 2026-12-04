import { expect, test } from '@playwright/test';
import { URLS } from '../support/env.js';
import { minimalPdf, PASSWORD } from '../support/helpers.js';
import { evidence, owasp } from './owasp.js';
import { apiClient, createCandidate, createJob, registerOrg, type Org } from './support.js';

/**
 * Control de acceso: autorización por objeto entre empresas (BOLA), por función (rol RECRUITER y
 * panel de la plataforma) e inventario (rutas internas y de documentación no expuestas).
 */
test.describe('access control', () => {
  let a: Org;
  let b: Org;
  let jobA: string;
  let candidateA: string;
  let interviewA: string;

  test.beforeAll(async () => {
    a = await registerOrg('bola-a');
    b = await registerOrg('bola-b');
    jobA = await createJob(a, 'Vacante privada de A');
    const candidate = await createCandidate(a, minimalPdf());
    expect(candidate.status()).toBe(201);
    candidateA = ((await candidate.json()) as { id: string }).id;
    const interview = await a.client.post(`/v1/orgs/${a.orgId}/interviews`, {
      data: { jobId: jobA, candidateId: candidateA },
    });
    expect(interview.status(), await interview.text()).toBe(201);
    interviewA = ((await interview.json()) as { id: string }).id;
  });

  test(
    'BOLA: another org cannot read A’s resources through A’s org path',
    owasp('API1:2023', 'A01:2021'),
    async () => {
      const paths = [
        `/v1/orgs/${a.orgId}/jobs`,
        `/v1/orgs/${a.orgId}/jobs/${jobA}`,
        `/v1/orgs/${a.orgId}/candidates`,
        `/v1/orgs/${a.orgId}/candidates/${candidateA}`,
        `/v1/orgs/${a.orgId}/candidates/${candidateA}/cv`,
        `/v1/orgs/${a.orgId}/interviews/${interviewA}`,
        `/v1/orgs/${a.orgId}/interviews/${interviewA}/report`,
        `/v1/orgs/${a.orgId}/jobs/${jobA}/challenge`,
      ];
      const codes: string[] = [];
      for (const path of paths) {
        const res = await b.client.get(path);
        codes.push(String(res.status()));
        expect([403, 404], path).toContain(res.status());
        expect(await res.text()).not.toContain('Vacante privada de A');
      }
      evidence(`B → A org paths: ${codes.join(', ')}`);
    },
  );

  test(
    'BOLA: A’s object ids are not reachable through B’s own org path (RLS + tenant filter)',
    owasp('API1:2023', 'A01:2021'),
    async () => {
      const paths = [
        `/v1/orgs/${b.orgId}/jobs/${jobA}`,
        `/v1/orgs/${b.orgId}/candidates/${candidateA}`,
        `/v1/orgs/${b.orgId}/candidates/${candidateA}/cv`,
        `/v1/orgs/${b.orgId}/interviews/${interviewA}`,
        `/v1/orgs/${b.orgId}/interviews/${interviewA}/report`,
      ];
      for (const path of paths) {
        const res = await b.client.get(path);
        expect(res.status(), path).toBe(404);
      }
      // Escrituras cruzadas: editar la vacante, cancelar la entrevista o invitar con ids de A.
      const patch = await b.client.patch(`/v1/orgs/${b.orgId}/jobs/${jobA}`, {
        data: { title: 'secuestrada' },
      });
      expect(patch.status()).toBe(404);
      const cancel = await b.client.post(`/v1/orgs/${b.orgId}/interviews/${interviewA}/cancel`);
      expect([404, 409]).toContain(cancel.status());
      const invite = await b.client.post(`/v1/orgs/${b.orgId}/interviews`, {
        data: { jobId: jobA, candidateId: candidateA },
      });
      expect([400, 404]).toContain(invite.status());
      // Decidir (descartar) la entrevista de A o archivar/restaurar a su candidato.
      const decide = await b.client.post(`/v1/orgs/${b.orgId}/interviews/${interviewA}/decision`, {
        data: { decision: 'REJECTED' },
      });
      expect(decide.status()).toBe(404);
      for (const action of ['archive', 'restore']) {
        const res = await b.client.post(`/v1/orgs/${b.orgId}/candidates/${candidateA}/${action}`);
        expect(res.status(), action).toBe(404);
      }
      const stillMine = await a.client.get(`/v1/orgs/${a.orgId}/jobs/${jobA}`);
      expect(((await stillMine.json()) as { title: string }).title).toBe('Vacante privada de A');
      const stillPending = await a.client.get(`/v1/orgs/${a.orgId}/interviews/${interviewA}`);
      expect(((await stillPending.json()) as { decision: string }).decision).toBe('PENDING');
      evidence(
        `cross-org writes: PATCH ${String(patch.status())}, cancel ${String(cancel.status())}, invite ${String(invite.status())}, decision ${String(decide.status())}`,
      );
    },
  );

  test(
    'function level: a RECRUITER cannot use OWNER-only functions',
    owasp('API5:2023', 'A01:2021'),
    async () => {
      const invitation = await a.client.post(`/v1/orgs/${a.orgId}/invitations`, {
        data: { email: `recruiter-${Date.now().toString(36)}@e2e.test`, role: 'RECRUITER' },
      });
      expect(invitation.status(), await invitation.text()).toBe(201);
      const { devOnlyToken } = (await invitation.json()) as { devOnlyToken?: string };
      expect(devOnlyToken).toBeDefined();

      const recruiter = await apiClient();
      const accepted = await recruiter.post('/v1/invitations/accept', {
        data: { token: devOnlyToken, name: 'Rocío Recruiter', password: PASSWORD },
      });
      expect(accepted.status(), await accepted.text()).toBeLessThan(300);

      // Puede trabajar (leer vacantes)...
      expect((await recruiter.get(`/v1/orgs/${a.orgId}/jobs`)).status()).toBe(200);
      // ...pero no invitar miembros (solo OWNER).
      const escalate = await recruiter.post(`/v1/orgs/${a.orgId}/invitations`, {
        data: { email: `owner-${Date.now().toString(36)}@e2e.test`, role: 'OWNER' },
      });
      expect(escalate.status()).toBe(403);
      evidence(`RECRUITER → POST invitations: ${String(escalate.status())}`);
      await recruiter.dispose();
    },
  );

  test(
    'platform admin endpoints are hidden (404) for normal users and need a session',
    owasp('API5:2023', 'API9:2023', 'A01:2021'),
    async () => {
      const paths = [
        '/v1/admin/overview',
        '/v1/admin/orgs',
        `/v1/admin/orgs/${a.orgId}`,
        '/v1/admin/audit',
      ];
      for (const path of paths) {
        expect((await a.client.get(path)).status(), path).toBe(404);
      }
      const suspend = await a.client.post(`/v1/admin/orgs/${b.orgId}/suspend`, {
        data: { reason: 'intento de escalada de privilegios' },
      });
      expect(suspend.status()).toBe(404);
      const anonymous = await apiClient();
      expect((await anonymous.get('/v1/admin/overview')).status()).toBe(401);
      await anonymous.dispose();
      // La web responde el mismo 404 en /admin para quien no es admin.
      const web = await apiClient({ baseURL: URLS.web });
      expect((await web.get('/admin')).status()).toBe(404);
      await web.dispose();
      evidence('non-admin → /v1/admin/*: 404 · anonymous: 401 · web /admin: 404');
    },
  );

  test(
    'inventory: no API docs or debug routes exposed; internal routes refuse unsigned calls',
    owasp('API9:2023', 'A05:2021'),
    async () => {
      const anonymous = await apiClient();
      for (const path of ['/api-docs', '/swagger', '/docs', '/graphql', '/v2/auth/me', '/debug']) {
        expect((await anonymous.get(path)).status(), path).toBe(404);
      }
      for (const path of [
        '/internal/v1/voice/redeem',
        '/internal/v1/runner/runs/00000000-0000-4000-8000-000000000000/result',
        '/internal/v1/jobs/evaluate-round',
      ]) {
        const res = await anonymous.post(path, { data: {} });
        expect([401, 403, 404], path).toContain(res.status());
      }
      await anonymous.dispose();
    },
  );
});
