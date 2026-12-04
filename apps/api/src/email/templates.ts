import type { Locale, Role } from '@hiremind/shared';
import type { EmailMessage } from './email.service.js';

/**
 * Plantillas de correo en texto plano + HTML simple, sin imágenes remotas ni pixeles de seguimiento.
 * Todo valor que viene de un usuario (nombres, títulos) se escapa en el HTML.
 */

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Un salto de línea en el asunto permitiría inyectar cabeceras: se colapsa a espacios.
function oneLine(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').trim();
}

function formatDate(date: Date, language: Locale): string {
  return new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date);
}

function layout(
  paragraphs: string[],
  cta: { label: string; url: string } | null,
  footer: string,
): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${p}</p>`).join('');
  const button = cta
    ? `<p style="margin:24px 0"><a href="${escapeHtml(cta.url)}" style="display:inline-block;background:#FFB224;color:#0B0C0E;padding:12px 20px;text-decoration:none;font-weight:600">${escapeHtml(cta.label)}</a></p>\n`
    : '';
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#0B0C0E;color:#ECEDEE;font-family:'IBM Plex Sans',Arial,sans-serif;font-size:15px;line-height:1.5">
<div style="max-width:560px;margin:0 auto;background:#121418;border:1px solid #2A2F38;padding:24px">
<p style="margin:0 0 20px;font-family:'IBM Plex Mono',monospace;font-size:12px;letter-spacing:.08em;color:#FFB224">HIREMIND AI</p>
${body}
${button}<p style="margin:0;color:#B7BCC6;font-size:13px">${footer}</p>
</div></body></html>`;
}

export interface CandidateInvitationInput {
  to: string;
  language: Locale;
  candidateName: string;
  organizationName: string;
  jobTitle: string;
  link: string;
  expiresAt: Date;
}

export function candidateInvitationEmail(input: CandidateInvitationInput): EmailMessage {
  const expires = formatDate(input.expiresAt, input.language);
  const name = input.candidateName;
  const org = input.organizationName;
  const job = input.jobTitle;

  if (input.language === 'es') {
    const subject = oneLine(`Tu entrevista para ${job} en ${org}`);
    const text = [
      `Hola ${name}:`,
      '',
      `${org} te invita a una entrevista técnica para el puesto ${job} en HireMind AI.`,
      'La entrevista incluye una conversación por voz, un reto de código y una defensa de tu solución.',
      'Antes de empezar te pediremos tu consentimiento para grabar.',
      '',
      `Entra con este link personal (vence el ${expires} UTC):`,
      input.link,
      '',
      'Si no esperabas este correo, ignóralo. No compartas el link: es solo para ti.',
    ].join('\n');
    const html = layout(
      [
        `Hola ${escapeHtml(name)}:`,
        `<strong>${escapeHtml(org)}</strong> te invita a una entrevista técnica para el puesto <strong>${escapeHtml(job)}</strong> en HireMind AI.`,
        'La entrevista incluye una conversación por voz, un reto de código y una defensa de tu solución. Antes de empezar te pediremos tu consentimiento para grabar.',
        `Tu link personal vence el ${escapeHtml(expires)} UTC.`,
      ],
      { label: 'Empezar la entrevista', url: input.link },
      'Si no esperabas este correo, ignóralo. No compartas el link: es solo para ti.',
    );
    return { to: input.to, subject, text, html };
  }

  const subject = oneLine(`Your interview for ${job} at ${org}`);
  const text = [
    `Hi ${name},`,
    '',
    `${org} invites you to a technical interview for the ${job} role on HireMind AI.`,
    'It includes a voice conversation, a coding challenge and a defense of your solution.',
    'Before starting we will ask for your consent to record.',
    '',
    `Join with this personal link (expires ${expires} UTC):`,
    input.link,
    '',
    'If you were not expecting this email, ignore it. Do not share the link: it is only for you.',
  ].join('\n');
  const html = layout(
    [
      `Hi ${escapeHtml(name)},`,
      `<strong>${escapeHtml(org)}</strong> invites you to a technical interview for the <strong>${escapeHtml(job)}</strong> role on HireMind AI.`,
      'It includes a voice conversation, a coding challenge and a defense of your solution. Before starting we will ask for your consent to record.',
      `Your personal link expires ${escapeHtml(expires)} UTC.`,
    ],
    { label: 'Start the interview', url: input.link },
    'If you were not expecting this email, ignore it. Do not share the link: it is only for you.',
  );
  return { to: input.to, subject, text, html };
}

export interface CandidateRejectionInput {
  to: string;
  language: Locale;
  candidateName: string;
  organizationName: string;
  jobTitle: string;
}

/**
 * Aviso breve y respetuoso de que el proceso no sigue. A propósito no lleva el motivo interno del
 * reclutador, ni links, ni datos de la evaluación.
 */
export function candidateRejectionEmail(input: CandidateRejectionInput): EmailMessage {
  const name = input.candidateName;
  const org = input.organizationName;
  const job = input.jobTitle;

  if (input.language === 'es') {
    const subject = oneLine(`Actualización sobre tu proceso para ${job} en ${org}`);
    const text = [
      `Hola ${name}:`,
      '',
      `Gracias por tu interés en el puesto ${job} y por el tiempo que dedicaste al proceso.`,
      `Después de revisarlo, ${org} decidió no continuar con tu candidatura para esta vacante.`,
      'Te deseamos mucho éxito en tu búsqueda.',
      '',
      'Este es un mensaje automático; no hace falta responderlo.',
    ].join('\n');
    const html = layout(
      [
        `Hola ${escapeHtml(name)}:`,
        `Gracias por tu interés en el puesto <strong>${escapeHtml(job)}</strong> y por el tiempo que dedicaste al proceso.`,
        `Después de revisarlo, <strong>${escapeHtml(org)}</strong> decidió no continuar con tu candidatura para esta vacante.`,
        'Te deseamos mucho éxito en tu búsqueda.',
      ],
      null,
      'Este es un mensaje automático; no hace falta responderlo.',
    );
    return { to: input.to, subject, text, html };
  }

  const subject = oneLine(`An update on your application for ${job} at ${org}`);
  const text = [
    `Hi ${name},`,
    '',
    `Thank you for your interest in the ${job} role and for the time you put into the process.`,
    `After careful review, ${org} has decided not to move forward with your application for this role.`,
    'We wish you every success in your search.',
    '',
    'This is an automated message; there is no need to reply.',
  ].join('\n');
  const html = layout(
    [
      `Hi ${escapeHtml(name)},`,
      `Thank you for your interest in the <strong>${escapeHtml(job)}</strong> role and for the time you put into the process.`,
      `After careful review, <strong>${escapeHtml(org)}</strong> has decided not to move forward with your application for this role.`,
      'We wish you every success in your search.',
    ],
    null,
    'This is an automated message; there is no need to reply.',
  );
  return { to: input.to, subject, text, html };
}

export interface TeamInvitationInput {
  to: string;
  language: Locale;
  organizationName: string;
  role: Role;
  link: string;
  expiresAt: Date;
  /** F8: nombre de la persona (alta desde el panel de la plataforma) para el saludo. */
  recipientName?: string | undefined;
}

export function teamInvitationEmail(input: TeamInvitationInput): EmailMessage {
  const expires = formatDate(input.expiresAt, input.language);
  const org = input.organizationName;
  if (input.language === 'es') {
    const role = input.role === 'OWNER' ? 'administrador' : 'reclutador';
    const subject = oneLine(`Te invitaron a ${org} en HireMind AI`);
    const hello = input.recipientName ? `Hola ${oneLine(input.recipientName)}:` : null;
    const text = [
      ...(hello ? [hello, ''] : []),
      `Te invitaron a unirte a ${org} en HireMind AI como ${role}.`,
      '',
      `Acepta la invitación con este link (vence el ${expires} UTC):`,
      input.link,
      '',
      'Si no esperabas este correo, ignóralo.',
    ].join('\n');
    const html = layout(
      [
        ...(hello ? [escapeHtml(hello)] : []),
        `Te invitaron a unirte a <strong>${escapeHtml(org)}</strong> en HireMind AI como ${role}.`,
        `La invitación vence el ${escapeHtml(expires)} UTC.`,
      ],
      { label: 'Aceptar invitación', url: input.link },
      'Si no esperabas este correo, ignóralo.',
    );
    return { to: input.to, subject, text, html };
  }
  const role = input.role === 'OWNER' ? 'an owner' : 'a recruiter';
  const subject = oneLine(`You were invited to ${org} on HireMind AI`);
  const hello = input.recipientName ? `Hi ${oneLine(input.recipientName)},` : null;
  const text = [
    ...(hello ? [hello, ''] : []),
    `You were invited to join ${org} on HireMind AI as ${role}.`,
    '',
    `Accept the invitation with this link (expires ${expires} UTC):`,
    input.link,
    '',
    'If you were not expecting this email, ignore it.',
  ].join('\n');
  const html = layout(
    [
      ...(hello ? [escapeHtml(hello)] : []),
      `You were invited to join <strong>${escapeHtml(org)}</strong> on HireMind AI as ${role}.`,
      `The invitation expires ${escapeHtml(expires)} UTC.`,
    ],
    { label: 'Accept invitation', url: input.link },
    'If you were not expecting this email, ignore it.',
  );
  return { to: input.to, subject, text, html };
}

export interface AiBudgetAlertInput {
  to: string;
  language: Locale;
  organizationName: string;
  /** warning = 80 % del tope; exceeded = 100 % (la IA de la empresa queda cortada). */
  level: 'warning' | 'exceeded';
  percent: number;
  capUsd: number;
  settingsUrl: string;
}

/** F8: aviso a los OWNER al 80 % y al 100 % del tope mensual de IA (una vez por mes). */
export function aiBudgetAlertEmail(input: AiBudgetAlertInput): EmailMessage {
  const org = input.organizationName;
  const cap = `US$${input.capUsd.toFixed(2)}`;
  const percent = String(Math.max(0, Math.min(999, Math.round(input.percent))));
  if (input.language === 'es') {
    const subject = oneLine(
      input.level === 'exceeded'
        ? `${org}: se alcanzó el tope mensual de IA`
        : `${org}: ya usaron el ${percent} % del tope mensual de IA`,
    );
    const lines = [
      input.level === 'exceeded'
        ? `${org} llegó al 100 % de su tope mensual de IA (${cap}). Las tareas de IA quedan en pausa hasta el próximo mes o hasta que se amplíe el tope.`
        : `${org} ya usó el ${percent} % de su tope mensual de IA (${cap}). Al llegar al 100 % las tareas de IA se pausan.`,
      'Las entrevistas en curso no se pierden: lo que dependa de la IA queda pendiente.',
    ];
    const text = [...lines, '', input.settingsUrl].join('\n');
    const html = layout(
      lines.map((l) => escapeHtml(l)),
      { label: 'Abrir HireMind', url: input.settingsUrl },
      'Recibes este aviso porque eres OWNER de la empresa. Llega una vez por mes.',
    );
    return { to: input.to, subject, text, html };
  }
  const subject = oneLine(
    input.level === 'exceeded'
      ? `${org}: monthly AI budget reached`
      : `${org}: ${percent}% of the monthly AI budget used`,
  );
  const lines = [
    input.level === 'exceeded'
      ? `${org} reached 100% of its monthly AI budget (${cap}). AI tasks are paused until next month or until the budget is raised.`
      : `${org} has used ${percent}% of its monthly AI budget (${cap}). AI tasks pause at 100%.`,
    'Interviews in progress are not lost: anything that depends on AI stays pending.',
  ];
  const text = [...lines, '', input.settingsUrl].join('\n');
  const html = layout(
    lines.map((l) => escapeHtml(l)),
    { label: 'Open HireMind', url: input.settingsUrl },
    'You receive this notice because you are an OWNER of the organization. It is sent once a month.',
  );
  return { to: input.to, subject, text, html };
}
