import { describe, expect, it } from 'vitest';
import {
  candidateInvitationEmail,
  candidateRejectionEmail,
  escapeHtml,
  teamInvitationEmail,
} from './templates.js';

const base = {
  to: 'ana@example.test',
  candidateName: 'Ana "<script>"',
  organizationName: 'Acme & Co',
  jobTitle: 'Dev\r\nBcc: victim@example.test',
  link: 'http://localhost:3000/i/abc',
  expiresAt: new Date('2026-12-10T12:00:00Z'),
};

describe('email templates', () => {
  it('escapes user values in HTML', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
    const mail = candidateInvitationEmail({ ...base, language: 'en' });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('Ana &quot;&lt;script&gt;&quot;');
    expect(mail.html).toContain('Acme &amp; Co');
  });

  it('never lets a newline into the subject (header injection)', () => {
    const mail = candidateInvitationEmail({ ...base, language: 'es' });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject.startsWith('Tu entrevista para Dev Bcc:')).toBe(true);
  });

  it('includes the link in text and HTML, with no tracking images', () => {
    for (const language of ['es', 'en'] as const) {
      const mail = candidateInvitationEmail({ ...base, language });
      expect(mail.text).toContain(base.link);
      expect(mail.html).toContain(`href="${base.link}"`);
      expect(mail.html).not.toMatch(/<img/i);
    }
  });

  it('builds the team invitation in both languages', () => {
    const es = teamInvitationEmail({ ...base, language: 'es', role: 'RECRUITER' });
    expect(es.subject).toBe('Te invitaron a Acme & Co en HireMind AI');
    expect(es.text).toContain('reclutador');
    const en = teamInvitationEmail({ ...base, language: 'en', role: 'OWNER' });
    expect(en.text).toContain('as an owner');
  });
});

describe('candidate rejection email', () => {
  const input = {
    to: 'ana@example.test',
    candidateName: 'Ana "<script>"',
    organizationName: 'Acme & Co',
    jobTitle: 'Dev\r\nBcc: victim@example.test',
  };

  it('is short, escaped, link-free and without header injection (es/en)', () => {
    for (const language of ['es', 'en'] as const) {
      const mail = candidateRejectionEmail({ ...input, language });
      expect(mail.subject).not.toMatch(/[\r\n]/);
      expect(mail.html).not.toContain('<script>');
      expect(mail.html).toContain('Acme &amp; Co');
      expect(mail.html).not.toMatch(/<a\s|<img/i);
      expect(mail.text).not.toMatch(/https?:\/\//);
    }
    expect(candidateRejectionEmail({ ...input, language: 'es' }).subject).toMatch(
      /^Actualización sobre tu proceso/,
    );
  });
});
