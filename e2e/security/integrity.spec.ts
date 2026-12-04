import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { signBody } from '@hiremind/shared/node';
import { grantPlatformAdmin } from '../support/db.js';
import { REPO_ROOT, TEST_SECRETS } from '../support/env.js';
import { evidence, owasp } from './owasp.js';
import { apiClient, expectNoLeak, registerOrg } from './support.js';

const GITHUB_WEBHOOK_SECRET = 'e2e-github-webhook-secret-not-real';
const ZERO_UUID = '00000000-0000-4000-8000-000000000000';

/**
 * Integridad de software y datos (firmas de webhooks y rutas internas), consumo seguro de APIs de
 * terceros, registro de auditoría y dependencias vulnerables.
 */
test.describe('integrity, logging and supply chain', () => {
  test(
    'GitHub webhook requires a valid HMAC signature over the raw body',
    owasp('A08:2021', 'API10:2023'),
    async () => {
      const client = await apiClient({ origin: null });
      const raw = JSON.stringify({ zen: 'Keep it logically awesome.', hook_id: 1 });
      const send = (signature?: string) =>
        client.post('/v1/webhooks/github', {
          headers: {
            'content-type': 'application/json',
            'x-github-event': 'ping',
            'x-github-delivery': '72d3162e-cc78-11e3-81ab-4c9367dc0958',
            ...(signature === undefined ? {} : { 'x-hub-signature-256': signature }),
          },
          data: raw,
        });
      const hmac = (secret: string, body: string) =>
        `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

      const missing = await send();
      const wrongSecret = await send(hmac('attacker-secret', raw));
      // Firma válida de otro cuerpo (el atacante altera el payload firmado).
      const tampered = await send(hmac(GITHUB_WEBHOOK_SECRET, `${raw} `));
      for (const res of [missing, wrongSecret, tampered]) {
        expect(res.status()).toBe(401);
        expectNoLeak(await res.text());
      }
      // Control: con la firma correcta pasa la verificación (el evento ping se ignora).
      const valid = await send(hmac(GITHUB_WEBHOOK_SECRET, raw));
      expect(valid.status()).not.toBe(401);
      evidence(
        `missing ${String(missing.status())}, wrong secret ${String(wrongSecret.status())}, tampered ${String(tampered.status())}, valid ${String(valid.status())}`,
      );
      await client.dispose();
    },
  );

  test(
    'runner results and voice gateway routes need a fresh HMAC signature (no replay)',
    owasp('A08:2021', 'API10:2023', 'API2:2023'),
    async () => {
      const client = await apiClient({ origin: null });
      const runnerBody = JSON.stringify({ status: 'passed', results: [] });
      const runnerPath = `/internal/v1/runner/runs/${ZERO_UUID}/result`;
      const voiceBody = JSON.stringify({ ticket: 'a'.repeat(43) });
      const post = (path: string, body: string, signature?: string) =>
        client.post(path, {
          headers: {
            'content-type': 'application/json',
            ...(signature === undefined ? {} : { 'x-hm-signature': signature }),
          },
          data: body,
        });
      const stale = Math.floor(Date.now() / 1000) - 3600;
      const cases = {
        runnerUnsigned: await post(runnerPath, runnerBody),
        runnerWrongSecret: await post(runnerPath, runnerBody, signBody('nope', runnerBody)),
        runnerReplay: await post(
          runnerPath,
          runnerBody,
          signBody(TEST_SECRETS.runner, runnerBody, stale),
        ),
        voiceUnsigned: await post('/internal/v1/voice/redeem', voiceBody),
        voiceWrongSecret: await post(
          '/internal/v1/voice/redeem',
          voiceBody,
          signBody('nope', voiceBody),
        ),
        voiceReplay: await post(
          '/internal/v1/voice/redeem',
          voiceBody,
          signBody(TEST_SECRETS.internal, voiceBody, stale),
        ),
        voiceRunnerSecret: await post(
          '/internal/v1/voice/redeem',
          voiceBody,
          signBody(TEST_SECRETS.runner, voiceBody),
        ),
      };
      for (const [name, res] of Object.entries(cases)) {
        expect(res.status(), name).toBe(401);
      }
      evidence(
        `${String(Object.keys(cases).length)} unsigned/forged/replayed internal calls → 401`,
      );
      await client.dispose();
    },
  );

  test(
    'Cloud Tasks job delivery requires a Google OIDC token',
    owasp('A08:2021', 'API10:2023', 'API5:2023'),
    async () => {
      const client = await apiClient({ origin: null });
      for (const authorization of [undefined, 'Bearer not-a-google-token-at-all-1234567890']) {
        const res = await client.post('/internal/v1/jobs/evaluate-round', {
          headers: authorization === undefined ? {} : { authorization },
          data: { interviewId: ZERO_UUID },
        });
        expect([401, 403, 404]).toContain(res.status());
        expect(res.status()).not.toBe(204);
      }
      await client.dispose();
    },
  );

  test(
    'privileged actions are written to the audit log with actor and reason',
    owasp('A09:2021'),
    async () => {
      const admin = await registerOrg('auditor');
      const target = await registerOrg('audited');
      expect(grantPlatformAdmin(admin.email)).toContain('updated');
      // La bandera se lee en cada petición: no hace falta volver a iniciar sesión.
      const reason = `Prueba de auditoría ${Date.now().toString(36)}`;
      const suspend = await admin.client.post(`/v1/admin/orgs/${target.orgId}/suspend`, {
        data: { reason },
      });
      expect(suspend.status(), await suspend.text()).toBe(200);
      const audit = await admin.client.get(`/v1/admin/audit?orgId=${target.orgId}`);
      expect(audit.status()).toBe(200);
      const { items } = (await audit.json()) as {
        items: { action: string; reason: string | null; actor: { email: string } | null }[];
      };
      const entry = items.find((i) => i.action === 'platform.org.suspended');
      expect(entry?.reason).toBe(reason);
      expect(entry?.actor?.email).toBe(admin.email);
      // El miembro suspendido queda fuera de inmediato.
      const blocked = await target.client.get(`/v1/orgs/${target.orgId}/jobs`);
      expect(blocked.status()).toBe(403);
      evidence(`audit entry platform.org.suspended by ${entry?.actor?.email ?? '?'}; member → 403`);
    },
  );

  test(
    'no known high/critical vulnerabilities in dependencies (pnpm audit)',
    owasp('A06:2021'),
    () => {
      test.setTimeout(90_000);
      const result = spawnSync('pnpm', ['audit', '--audit-level', 'high', '--json'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        timeout: 80_000,
      });
      let report: { metadata?: { vulnerabilities?: Record<string, number> } };
      try {
        report = JSON.parse(result.stdout) as typeof report;
      } catch {
        test.skip(true, 'pnpm audit unavailable (offline registry)');
        return;
      }
      const counts = report.metadata?.vulnerabilities;
      test.skip(counts === undefined, 'pnpm audit returned no metadata (offline registry)');
      expect((counts?.high ?? 0) + (counts?.critical ?? 0)).toBe(0);
      evidence(
        `pnpm audit: critical ${String(counts?.critical ?? 0)}, high ${String(counts?.high ?? 0)}, moderate ${String(counts?.moderate ?? 0)}`,
      );
    },
  );
});
