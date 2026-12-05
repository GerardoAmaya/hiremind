import type { Locale } from '@hiremind/shared';
import type { EmailMessage } from './email.service.js';
import { escapeHtml, formatDate, layout, oneLine } from './templates.js';

// ---------- Cuentas de candidato ----------

export interface CandidateMagicLinkInput {
  to: string;
  language: Locale;
  link: string;
  expiresAt: Date;
}

/** Link mágico de entrada a la cuenta de candidato (un solo uso, vence en minutos). */
export function candidateMagicLinkEmail(input: CandidateMagicLinkInput): EmailMessage {
  const expires = formatDate(input.expiresAt, input.language);
  if (input.language === 'es') {
    const subject = 'Tu link para entrar a HireMind';
    const text = [
      'Hola:',
      '',
      `Usa este link para entrar a tu cuenta de candidato (sirve una sola vez y vence el ${expires} UTC):`,
      input.link,
      '',
      'Si no lo pediste tú, ignora este correo: sin el link nadie puede entrar.',
    ].join('\n');
    const html = layout(
      [
        'Hola:',
        `Usa este botón para entrar a tu cuenta de candidato. Sirve una sola vez y vence el ${escapeHtml(expires)} UTC.`,
      ],
      { label: 'Entrar a mi cuenta', url: input.link },
      'Si no lo pediste tú, ignora este correo: sin el link nadie puede entrar.',
    );
    return { to: input.to, subject, text, html };
  }
  const subject = 'Your HireMind sign-in link';
  const text = [
    'Hi,',
    '',
    `Use this link to sign in to your candidate account (single use, expires ${expires} UTC):`,
    input.link,
    '',
    'If you did not request it, ignore this email: nobody can sign in without the link.',
  ].join('\n');
  const html = layout(
    [
      'Hi,',
      `Use this button to sign in to your candidate account. It works once and expires ${escapeHtml(expires)} UTC.`,
    ],
    { label: 'Sign in to my account', url: input.link },
    'If you did not request it, ignore this email: nobody can sign in without the link.',
  );
  return { to: input.to, subject, text, html };
}

export interface AccountApplicationReceiptInput {
  to: string;
  language: Locale;
  applicantName: string;
  organizationName: string;
  jobTitle: string;
  applicationsLink: string;
  deletionLink: string;
}

/**
 * Acuse de una aplicación hecha con la cuenta (correo ya verificado: no hay que confirmar). Lleva el
 * link de borrado de esa empresa: sigue sirviendo aunque la persona borre su cuenta después.
 */
export function accountApplicationReceiptEmail(
  input: AccountApplicationReceiptInput,
): EmailMessage {
  const name = oneLine(input.applicantName);
  const org = oneLine(input.organizationName);
  const job = oneLine(input.jobTitle);
  const deletion = `<a href="${escapeHtml(input.deletionLink)}" style="color:#FFB224">`;
  if (input.language === 'es') {
    const subject = oneLine(`Aplicaste a ${job} en ${org}`);
    const text = [
      `Hola ${name}:`,
      '',
      `Tu aplicación al puesto ${job} en ${org} ya está en su bandeja. Sigue su estado en tu cuenta:`,
      input.applicationsLink,
      '',
      'Para borrar tus datos en esa empresa (CV, perfil y aplicación), usa este link cuando quieras:',
      input.deletionLink,
    ].join('\n');
    const html = layout(
      [
        `Hola ${escapeHtml(name)}:`,
        `Tu aplicación al puesto <strong>${escapeHtml(job)}</strong> en <strong>${escapeHtml(org)}</strong> ya está en su bandeja.`,
      ],
      { label: 'Ver mis aplicaciones', url: input.applicationsLink },
      `Puedes ${deletion}borrar tus datos en esa empresa</a> (CV, perfil y aplicación) cuando quieras.`,
    );
    return { to: input.to, subject, text, html };
  }
  const subject = oneLine(`You applied to ${job} at ${org}`);
  const text = [
    `Hi ${name},`,
    '',
    `Your application for the ${job} role at ${org} is in their inbox. Follow its status in your account:`,
    input.applicationsLink,
    '',
    'To delete your data at that company (CV, profile and application), use this link at any time:',
    input.deletionLink,
  ].join('\n');
  const html = layout(
    [
      `Hi ${escapeHtml(name)},`,
      `Your application for the <strong>${escapeHtml(job)}</strong> role at <strong>${escapeHtml(org)}</strong> is in their inbox.`,
    ],
    { label: 'View my applications', url: input.applicationsLink },
    `You can ${deletion}delete your data at that company</a> (CV, profile and application) at any time.`,
  );
  return { to: input.to, subject, text, html };
}
