import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { testEnv } from '../test/test-app.js';
import { SmtpEmailService } from './email.service.js';
import { candidateInvitationEmail } from './templates.js';

/**
 * Contra Mailpit real (docker compose o el CI). Se activa con TEST_SMTP_PORT y TEST_MAILPIT_URL,
 * p. ej. TEST_SMTP_PORT=1026 TEST_MAILPIT_URL=http://localhost:8026 pnpm --filter @hiremind/api test
 */
const smtpPort = process.env.TEST_SMTP_PORT;
const mailpitUrl = process.env.TEST_MAILPIT_URL;

describe.skipIf(smtpPort === undefined || mailpitUrl === undefined)(
  'SmtpEmailService (Mailpit integration)',
  () => {
    it('delivers the invitation over SMTP', async () => {
      const email = new SmtpEmailService(
        testEnv({ SMTP_HOST: '127.0.0.1', SMTP_PORT: Number(smtpPort) }),
      );
      const to = `candidate-${randomUUID()}@example.test`;
      try {
        await email.send(
          candidateInvitationEmail({
            to,
            language: 'es',
            candidateName: 'Ana Ejemplo',
            organizationName: 'TechTeam Solutions',
            jobTitle: 'Backend Engineer',
            link: 'http://localhost:3000/i/integration-token',
            expiresAt: new Date(Date.now() + 86_400_000),
          }),
        );
      } finally {
        email.onModuleDestroy();
      }
      const res = await fetch(
        `${mailpitUrl ?? ''}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { messages: { Subject: string }[] };
      expect(body.messages).toHaveLength(1);
      expect(body.messages[0]?.Subject).toBe(
        'Tu entrevista para Backend Engineer en TechTeam Solutions',
      );
    });
  },
);
