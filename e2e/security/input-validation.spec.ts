import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { minimalPdf, PASSWORD, uniqueEmail } from '../support/helpers.js';
import { evidence, owasp } from './owasp.js';
import {
  apiClient,
  createCandidate,
  createJob,
  expectNoLeak,
  registerOrg,
  type Org,
} from './support.js';

/**
 * Validación de entrada en lista blanca: asignación masiva, inyección, tamaños y tipos de archivo,
 * JSON malformado, parámetros de ruta y SSRF (la API nunca hace fetch a URLs del usuario).
 */
test.describe('input validation', () => {
  let org: Org;
  let jobId: string;

  test.beforeAll(async () => {
    org = await registerOrg('input');
    jobId = await createJob(org, 'Vacante de validación');
  });

  test(
    'mass assignment: unknown or privileged fields are rejected, never silently applied',
    owasp('API3:2023', 'A04:2021', 'A01:2021'),
    async () => {
      const anonymous = await apiClient();
      const register = await anonymous.post('/v1/auth/register', {
        data: {
          email: uniqueEmail('mass'),
          password: PASSWORD,
          name: 'Mass Assign',
          organizationName: 'Mass Org',
          isPlatformAdmin: true,
          role: 'OWNER',
        },
      });
      expect(register.status()).toBe(400);
      expectNoLeak(await register.text());
      await anonymous.dispose();

      const patchOrg = await org.client.patch(`/v1/orgs/${org.orgId}/jobs/${jobId}`, {
        data: { organizationId: '00000000-0000-4000-8000-000000000000' },
      });
      expect(patchOrg.status()).toBe(400);
      const patchId = await org.client.patch(`/v1/orgs/${org.orgId}/jobs/${jobId}`, {
        data: { id: '00000000-0000-4000-8000-000000000000', title: 'x' },
      });
      expect(patchId.status()).toBe(400);

      const consent = await org.client.post('/v1/candidate/consent', {
        data: { accepted: true, interviewId: '00000000-0000-4000-8000-000000000000' },
      });
      expect([400, 401]).toContain(consent.status());

      // El dato sigue intacto.
      const job = await org.client.get(`/v1/orgs/${org.orgId}/jobs/${jobId}`);
      expect(((await job.json()) as { title: string }).title).toBe('Vacante de validación');
      evidence(
        `register+isPlatformAdmin ${String(register.status())}, PATCH organizationId ${String(patchOrg.status())}, PATCH id ${String(patchId.status())}`,
      );
    },
  );

  test(
    'injection payloads are treated as data (parameterized queries, no 500)',
    owasp('A03:2021', 'API8:2023'),
    async () => {
      const payloads = [
        "' OR '1'='1' --",
        '"; DROP TABLE "User"; --',
        '1\' UNION SELECT password_hash FROM "User"--',
        '{"$gt":""}',
        '$(touch /tmp/pwned)',
        '<script>alert(1)</script>',
      ];
      const anonymous = await apiClient();
      for (const payload of payloads) {
        const login = await anonymous.post('/v1/auth/login', {
          data: { email: payload, password: payload },
        });
        expect([400, 401], payload).toContain(login.status());
        expectNoLeak(await login.text());
      }
      // Objeto en vez de string (inyección de operadores estilo NoSQL). Van 7 logins: bajo el
      // límite de 10/min por IP.
      const typed = await anonymous.post('/v1/auth/login', {
        data: { email: { $ne: null }, password: { $gt: '' } },
      });
      expect(typed.status()).toBe(400);
      await anonymous.dispose();

      // Guardado como texto literal y devuelto igual, sin romper la consulta.
      const sqli = payloads[1] ?? '';
      const patch = await org.client.patch(`/v1/orgs/${org.orgId}/jobs/${jobId}`, {
        data: { description: `Descripción con ${sqli} y ${payloads[5] ?? ''} dentro del texto.` },
      });
      expect(patch.status(), await patch.text()).toBe(200);
      const job = await org.client.get(`/v1/orgs/${org.orgId}/jobs/${jobId}`);
      expect(((await job.json()) as { description: string }).description).toContain(sqli);
      const list = await org.client.get(`/v1/orgs/${org.orgId}/jobs`);
      expect(list.status()).toBe(200);
      evidence(`${String(payloads.length)} payloads → 400/401, stored literally, no 500`);
    },
  );

  test(
    'malformed JSON, oversized bodies and invalid ids fail cleanly without stack traces',
    owasp('API4:2023', 'A05:2021', 'A04:2021'),
    async () => {
      const anonymous = await apiClient();
      const malformed = await anonymous.post('/v1/auth/login', {
        headers: { 'content-type': 'application/json' },
        data: '{"email": "a@b.c", "password": ',
      });
      expect(malformed.status()).toBe(400);
      expectNoLeak(await malformed.text());

      const huge = await anonymous.post('/v1/auth/login', {
        headers: { 'content-type': 'application/json' },
        data: JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(64 * 1024) }),
      });
      expect(huge.status()).toBe(413);
      expectNoLeak(await huge.text());
      await anonymous.dispose();

      for (const bad of ['not-a-uuid', '1%20OR%201=1', '..%2F..%2Fetc%2Fpasswd']) {
        const res = await org.client.get(`/v1/orgs/${org.orgId}/jobs/${bad}`);
        expect([400, 404], bad).toContain(res.status());
        expectNoLeak(await res.text());
      }
      const badOrg = await org.client.get('/v1/orgs/not-a-uuid/jobs');
      expect([400, 403, 404]).toContain(badOrg.status());
      evidence(
        `malformed ${String(malformed.status())}, 64KB body ${String(huge.status())}, bad uuid 400/404`,
      );
    },
  );

  test(
    'CV upload validates real type (magic bytes) and size',
    owasp('A04:2021', 'API4:2023', 'A03:2021'),
    async () => {
      // HTML disfrazado de PDF (content-type y extensión falsos).
      const spoofed = await org.client.post(`/v1/orgs/${org.orgId}/candidates`, {
        multipart: {
          name: 'Spoof',
          email: uniqueEmail('spoof'),
          cv: {
            name: 'cv.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('<html><script>alert(1)</script></html>'),
          },
        },
      });
      expect(spoofed.status()).toBe(415);
      expectNoLeak(await spoofed.text());

      // 5 MB + 1 KB: multer corta el stream.
      const big = Buffer.concat([minimalPdf(), Buffer.alloc(5 * 1024 * 1024 + 1024, 0x20)]);
      const oversized = await createCandidate(org, big, 'Big File');
      expect(oversized.status()).toBe(413);

      const ok = await createCandidate(org, minimalPdf(), 'Valid PDF');
      expect(ok.status()).toBe(201);
      // El CV solo sale por URL firmada que expira, nunca por una ruta pública.
      const id = ((await ok.json()) as { id: string }).id;
      const cv = await org.client.get(`/v1/orgs/${org.orgId}/candidates/${id}/cv`);
      expect(cv.status()).toBe(200);
      const body = (await cv.json()) as { url: string };
      expect(body.url).toMatch(/X-Amz-Signature=/);
      expect(body.url).toMatch(/X-Amz-Expires=\d+/);
      evidence(
        `spoofed PDF ${String(spoofed.status())}, >5MB ${String(oversized.status())}, signed URL`,
      );
    },
  );

  test.describe('SSRF', () => {
    let canary: Server;
    let hits = 0;
    let canaryUrl = '';

    test.beforeAll(async () => {
      canary = createServer((_req, res) => {
        hits += 1;
        res.end('canary');
      });
      await new Promise<void>((resolve) => canary.listen(0, '127.0.0.1', resolve));
      canaryUrl = `http://127.0.0.1:${String((canary.address() as AddressInfo).port)}/ssrf`;
    });

    test.afterAll(async () => {
      await new Promise<void>((resolve) => {
        canary.close(() => {
          resolve();
        });
      });
    });

    test(
      'the API never fetches user-supplied URLs; URL-ish extra fields are rejected',
      owasp('API7:2023', 'A10:2021'),
      async () => {
        const urls = [canaryUrl, 'http://169.254.169.254/latest/meta-data/', 'file:///etc/passwd'];
        // URLs en campos de texto libre: se guardan como texto, nadie las visita.
        const patch = await org.client.patch(`/v1/orgs/${org.orgId}/jobs/${jobId}`, {
          data: { description: `Ver ${urls.join(' y ')} para el contexto del puesto y el equipo.` },
        });
        expect(patch.status()).toBe(200);
        const candidate = await org.client.post(`/v1/orgs/${org.orgId}/candidates`, {
          multipart: {
            name: canaryUrl,
            email: uniqueEmail('ssrf'),
            cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: minimalPdf() },
          },
        });
        expect([201, 400]).toContain(candidate.status());

        // Campos de URL que no existen en el contrato: lista blanca → 400.
        for (const field of ['avatarUrl', 'webhookUrl', 'callbackUrl', 'repoUrl', 'cvUrl']) {
          const res = await org.client.patch(`/v1/orgs/${org.orgId}/jobs/${jobId}`, {
            data: { [field]: canaryUrl },
          });
          expect(res.status(), field).toBe(400);
        }
        // Margen para trabajos en segundo plano (perfil del CV con IA de fixtures).
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        expect(hits).toBe(0);
        evidence(`canary hits: ${String(hits)}; 5 URL fields rejected with 400`);
      },
    );
  });
});
