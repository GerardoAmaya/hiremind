#!/usr/bin/env node
/**
 * Semilla del demo: maneja SOLO la API pública por HTTP (sin tocar la base), así que sirve igual en
 * local y en producción. Es idempotente: si el dueño ya existe, inicia sesión y completa lo que falte.
 *
 * Crea: empresa "Acme Demo", un RECRUITER (invitado y aceptado), 2 vacantes OPEN (API en español y
 * FULLSTACK en inglés), 3 candidatos ficticios con un CV PDF generado aquí y sus entrevistas
 * (una INVITED, una CONSENTED por las rutas del candidato y una CANCELLED).
 *
 * Variables:
 *   SEED_BASE_URL        http://localhost:3000/api (por el rewrite de la web) o la API directa
 *   DEMO_OWNER_EMAIL     email del dueño (los demás usan alias +recruiter, +candidato1...)
 *   DEMO_OWNER_PASSWORD  contraseña del dueño (y del recruiter), 12+ caracteres
 *   DEMO_ORIGIN          origen permitido por CORS_ORIGINS (http://localhost:3000)
 *
 * Uso: pnpm --filter @hiremind/api seed:demo
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) process.loadEnvFile(envFile);

const BASE_URL = (process.env.SEED_BASE_URL ?? 'http://localhost:3000/api').replace(/\/+$/, '');
const ORIGIN = process.env.DEMO_ORIGIN ?? 'http://localhost:3000';
const OWNER_EMAIL = process.env.DEMO_OWNER_EMAIL?.trim().toLowerCase();
const PASSWORD = process.env.DEMO_OWNER_PASSWORD;
const ORG_NAME = 'Acme Demo';
// Personas globales sembradas por la migración (Lucía conductual y Diego defensa, es/en).
const PERSONAS = {
  es: {
    behavioral: '00000000-0000-7000-8000-00000000f201',
    defense: '00000000-0000-7000-8000-00000000f203',
  },
  en: {
    behavioral: '00000000-0000-7000-8000-00000000f202',
    defense: '00000000-0000-7000-8000-00000000f204',
  },
};

if (!OWNER_EMAIL || !/^[^@\s]+@[^@\s]+$/.test(OWNER_EMAIL)) fail('DEMO_OWNER_EMAIL is required');
if (!PASSWORD || PASSWORD.length < 12) fail('DEMO_OWNER_PASSWORD (12+ chars) is required');

function fail(message) {
  console.error(`seed-demo: ${message}`);
  process.exit(1);
}

/** Alias con +etiqueta sobre el email del dueño: ana@x.com -> ana+recruiter@x.com. */
function alias(email, tag) {
  const [local, domain] = email.split('@');
  return `${local.split('+')[0]}+${tag}@${domain}`;
}

/** Cliente HTTP mínimo con su propio jar de cookies (una sesión por actor). */
class Client {
  constructor(name) {
    this.name = name;
    this.cookies = new Map();
  }

  async request(method, path, { json, form } = {}) {
    const headers = { origin: ORIGIN, accept: 'application/json' };
    if (json !== undefined) headers['content-type'] = 'application/json';
    if (this.cookies.size > 0) {
      headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      const value = decodeURIComponent(pair.slice(eq + 1));
      if (value === '') this.cookies.delete(pair.slice(0, eq));
      else this.cookies.set(pair.slice(0, eq), value);
    }
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { error: 'invalid_response', message: text.slice(0, 200) };
    }
    return { status: res.status, body };
  }

  async expect(method, path, statuses, options) {
    const res = await this.request(method, path, options);
    if (!statuses.includes(res.status)) {
      // Solo el código y el mensaje de la API: nunca cookies ni contraseñas.
      fail(
        `${this.name} ${method} ${path} -> ${res.status} ${res.body?.error ?? ''} ${res.body?.message ?? ''}`,
      );
    }
    return res;
  }
}

/** PDF mínimo válido (una página con texto Helvetica), sin dependencias. Solo ASCII. */
function buildPdf(lines) {
  const escape = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '?');
  const text = lines
    .map((line, i) => `${i === 0 ? '' : '0 -18 Td '}(${escape(line)}) Tj`)
    .join('\n');
  const content = `BT /F1 12 Tf 72 740 Td\n${text}\nET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

// Personas ficticias: cualquier parecido con la realidad es coincidencia.
const CANDIDATES = [
  {
    tag: 'candidato1',
    name: 'Ana Ejemplo',
    outcome: 'INVITED',
    cv: [
      'Ana Ejemplo - Backend Developer (ficticio)',
      '5 anos de experiencia con Node.js, NestJS y PostgreSQL.',
      'Empresa Ficticia S.A. (2021-2026): APIs REST, colas con BullMQ, observabilidad.',
      'Startup Inventada (2019-2021): microservicios en TypeScript.',
      'Idiomas: espanol (nativo), ingles (B2).',
    ],
  },
  {
    tag: 'candidato2',
    name: 'Bruno Prueba',
    outcome: 'CONSENTED',
    cv: [
      'Bruno Prueba - Fullstack Engineer (fictional)',
      '7 years with React, Next.js, Node.js and AWS.',
      'Imaginary Corp (2020-2026): led a design system and a payments dashboard.',
      'Sample Labs (2018-2020): GraphQL APIs and CI/CD pipelines.',
      'Languages: Spanish, English (C1).',
    ],
  },
  {
    tag: 'candidato3',
    name: 'Carla Muestra',
    outcome: 'CANCELLED',
    cv: [
      'Carla Muestra - Junior Developer (ficticio)',
      '1 ano de experiencia con Python, Django y PostgreSQL.',
      'Bootcamp Imaginario (2025): proyecto final de una API de reservas.',
      'Idiomas: espanol (nativo), ingles (B1).',
    ],
  },
];

const JOBS = [
  {
    key: 'api',
    language: 'es',
    input: {
      title: 'Backend Engineer (Node.js)',
      description:
        'Buscamos una persona que diseñe y mantenga APIs REST con NestJS y PostgreSQL, con foco en calidad, pruebas y seguridad.',
      level: 'MID',
      stack: ['TypeScript', 'NestJS', 'PostgreSQL'],
      language: 'es',
      template: 'API',
      challengeMinutes: 60,
      aiAllowed: false,
      status: 'OPEN',
    },
  },
  {
    key: 'fullstack',
    language: 'en',
    input: {
      title: 'Fullstack Engineer (React + Node)',
      description:
        'Build product features end to end with React, Next.js and Node.js. You will own UI, APIs and tests for the hiring dashboard.',
      level: 'SENIOR',
      stack: ['TypeScript', 'React', 'Next.js', 'Node.js'],
      language: 'en',
      template: 'FULLSTACK',
      challengeMinutes: 90,
      aiAllowed: true,
      status: 'OPEN',
    },
  },
];

function tokenFromLink(link) {
  return /\/i\/([A-Za-z0-9_-]+)$/.exec(link ?? '')?.[1];
}

async function main() {
  console.warn(`seed-demo: ${BASE_URL}`);
  const owner = new Client('owner');

  // 1. Dueño y empresa.
  let session;
  const login = await owner.request('POST', '/v1/auth/login', {
    json: { email: OWNER_EMAIL, password: PASSWORD },
  });
  if (login.status === 200) {
    session = login.body;
  } else if (login.status === 401) {
    session = (
      await owner.expect('POST', '/v1/auth/register', [201], {
        json: {
          email: OWNER_EMAIL,
          password: PASSWORD,
          name: 'Demo Owner',
          organizationName: ORG_NAME,
          locale: 'es',
        },
      })
    ).body;
  } else {
    fail(`login -> ${login.status} ${login.body?.error ?? ''}`);
  }
  const orgId = session.organization.id;
  const org = `/v1/orgs/${orgId}`;

  // 2. Recruiter invitado y aceptado (fuera de producción, con el token de desarrollo).
  const recruiterEmail = alias(OWNER_EMAIL, 'recruiter');
  let recruiterStatus = 'already a member';
  const invitation = await owner.expect('POST', `${org}/invitations`, [201, 409], {
    json: { email: recruiterEmail, role: 'RECRUITER' },
  });
  if (invitation.status === 201) {
    if (invitation.body.devOnlyToken) {
      const recruiter = new Client('recruiter');
      const accepted = await recruiter.expect('POST', '/v1/invitations/accept', [200, 401, 409], {
        json: { token: invitation.body.devOnlyToken, name: 'Demo Recruiter', password: PASSWORD },
      });
      recruiterStatus =
        accepted.status === 200 ? 'invited and accepted' : `invited (accept -> ${accepted.status})`;
    } else {
      recruiterStatus = 'invited (accept it from the email)';
    }
  }

  // 3. Vacantes (por título).
  const existingJobs = (await owner.expect('GET', `${org}/jobs`, [200])).body.items;
  const jobs = {};
  for (const job of JOBS) {
    const found = existingJobs.find((j) => j.title === job.input.title);
    jobs[job.key] =
      found ??
      (
        await owner.expect('POST', `${org}/jobs`, [201], {
          json: {
            ...job.input,
            behavioralPersonaId: PERSONAS[job.language].behavioral,
            defensePersonaId: PERSONAS[job.language].defense,
          },
        })
      ).body;
    if (jobs[job.key].status !== 'OPEN') {
      jobs[job.key] = (
        await owner.expect('PATCH', `${org}/jobs/${jobs[job.key].id}`, [200], {
          json: { status: 'OPEN' },
        })
      ).body;
    }
  }

  // 4. Candidatos (por email) con su CV.
  const existingCandidates = (await owner.expect('GET', `${org}/candidates`, [200])).body.items;
  const interviews = (await owner.expect('GET', `${org}/interviews`, [200])).body.items;
  const summary = [];
  for (const [index, c] of CANDIDATES.entries()) {
    const email = alias(OWNER_EMAIL, c.tag);
    let candidate = existingCandidates.find((x) => x.email === email);
    if (!candidate) {
      const form = new FormData();
      form.append('name', c.name);
      form.append('email', email);
      form.append('cv', new Blob([buildPdf(c.cv)], { type: 'application/pdf' }), 'cv.pdf');
      candidate = (await owner.expect('POST', `${org}/candidates`, [201], { form })).body;
    }

    // 5. Entrevistas: candidato 1 y 3 en la vacante API, candidato 2 en la FULLSTACK.
    const job = index === 1 ? jobs.fullstack : jobs.api;
    let interview = interviews.find((i) => i.candidateId === candidate.id && i.jobId === job.id);
    let link;
    if (!interview) {
      interview = (
        await owner.expect('POST', `${org}/interviews`, [201], {
          json: { jobId: job.id, candidateId: candidate.id },
        })
      ).body;
      link = interview.devOnlyMagicLink;
    }

    if (c.outcome === 'CONSENTED' && interview.status === 'INVITED') {
      if (!link) {
        // Re-ejecución fuera de producción: un link nuevo para poder consentir.
        const resent = await owner.expect(
          'POST',
          `${org}/interviews/${interview.id}/resend`,
          [200],
        );
        link = resent.body.devOnlyMagicLink;
      }
      const token = tokenFromLink(link);
      if (token) {
        const candidateClient = new Client('candidate');
        await candidateClient.expect('POST', '/v1/candidate/sessions', [200], { json: { token } });
        const consented = await candidateClient.expect('POST', '/v1/candidate/consent', [200], {
          json: { accepted: true, consentVersion: '2026-12' },
        });
        interview = { ...interview, status: consented.body.status };
      }
    }
    if (
      c.outcome === 'CANCELLED' &&
      !['CANCELLED', 'COMPLETED', 'EXPIRED'].includes(interview.status)
    ) {
      interview = (await owner.expect('POST', `${org}/interviews/${interview.id}/cancel`, [200]))
        .body;
    }

    summary.push({
      candidate: c.name,
      email,
      job: job.title,
      status: interview.status,
      profile: candidate.profileStatus,
      magicLink: interview.status === 'CANCELLED' ? '-' : (link ?? '(sent by email)'),
    });
  }

  console.warn('\nseed-demo: done');
  console.warn(`  organization: ${session.organization.name} (${orgId})`);
  console.warn(`  owner:        ${OWNER_EMAIL}`);
  console.warn(`  recruiter:    ${recruiterEmail} - ${recruiterStatus}`);
  console.warn(
    `  jobs:         ${Object.values(jobs)
      .map((j) => `${j.title} [${j.status}]`)
      .join(', ')}`,
  );
  console.table(summary);
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : 'unexpected error');
});
