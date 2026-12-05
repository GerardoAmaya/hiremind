#!/usr/bin/env node
/**
 * Semilla del demo: maneja SOLO la API pública por HTTP (sin tocar la base), así que sirve igual en
 * local y en producción. Es idempotente: si el dueño ya existe, inicia sesión y completa lo que falte.
 *
 * Crea: empresa "TechTeam Solutions", un RECRUITER (invitado y aceptado), 11 vacantes de las 6 categorías
 * (borrador, abiertas y cerrada; contaduría y RR. HH. con entrevista técnica en vez de reto), 3 candidatos ficticios con CV en formato Harvard (scripts/demo-cvs.mjs) y sus entrevistas
 * (una INVITED, una CONSENTED por las rutas del candidato y una CANCELLED). Cada vacante lleva
 * datos de publicación realistas (modalidad, ciudad, contrato, salario y listas); al re-ejecutar
 * se actualizan con PATCH solo si cambiaron.
 *
 * Variables:
 *   SEED_BASE_URL        http://localhost:3000/api (por el rewrite de la web) o la API directa
 *   DEMO_OWNER_EMAIL     email del dueño (los demás usan alias +recruiter, +candidato1...)
 *   DEMO_OWNER_NAME      nombre del dueño (por defecto "Demo Owner")
 *   DEMO_OWNER_PASSWORD  contraseña del dueño (y del recruiter), 12+ caracteres
 *   DEMO_ORIGIN          origen permitido por CORS_ORIGINS (http://localhost:3000)
 *   SEED_PUBLISH_OPEN    1 = publica en la página de empleos las vacantes abiertas (opcional)
 *
 * Uso: pnpm --filter @hiremind/api seed:demo
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEMO_CVS, renderHarvardCv } from './demo-cvs.mjs';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) process.loadEnvFile(envFile);

const BASE_URL = (process.env.SEED_BASE_URL ?? 'http://localhost:3000/api').replace(/\/+$/, '');
const ORIGIN = process.env.DEMO_ORIGIN ?? 'http://localhost:3000';
const OWNER_EMAIL = process.env.DEMO_OWNER_EMAIL?.trim().toLowerCase();
const OWNER_NAME = process.env.DEMO_OWNER_NAME?.trim().slice(0, 100) || 'Demo Owner';
const PASSWORD = process.env.DEMO_OWNER_PASSWORD;
const ORG_NAME = 'TechTeam Solutions';
const PUBLISH_OPEN = process.env.SEED_PUBLISH_OPEN === '1';
// Personas globales sembradas por la migración (Lucía conductual; la de defensa también hace la entrevista técnica).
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

// Personas ficticias: cualquier parecido con la realidad es coincidencia.
const CANDIDATES = [
  { tag: 'candidato1', outcome: 'INVITED' },
  { tag: 'candidato2', outcome: 'CONSENTED' },
  { tag: 'candidato3', outcome: 'CANCELLED' },
].map((c) => ({ ...c, name: DEMO_CVS[c.tag].name, cv: DEMO_CVS[c.tag] }));

/** Preguntas de una entrevista técnica (modo TECHNICAL_INTERVIEW: sin reto, calificación ni defensa). */
const q = (text, expectedPoints = null) => ({ text, expectedPoints });

/**
 * Vacantes de las 6 categorías, en los tres estados. Las de contaduría y RR. HH. marcadas con
 * evaluationMode TECHNICAL_INTERVIEW no tienen reto: Jason (persona técnica) hace las preguntas por voz.
 */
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
      category: 'ENGINEERING',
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
      category: 'ENGINEERING',
      template: 'FULLSTACK',
      challengeMinutes: 90,
      aiAllowed: true,
      status: 'OPEN',
    },
  },
  {
    key: 'devops',
    language: 'es',
    input: {
      title: 'DevOps Engineer (GCP)',
      description:
        'Automatizar despliegues en Cloud Run, pipelines de CI con GitHub Actions y observabilidad para servicios Node.js.',
      level: 'SENIOR',
      stack: ['Docker', 'GitHub Actions', 'Google Cloud Run', 'Terraform'],
      language: 'es',
      category: 'ENGINEERING',
      template: 'API',
      challengeMinutes: 60,
      aiAllowed: false,
      status: 'DRAFT',
    },
  },
  {
    key: 'qa',
    language: 'es',
    input: {
      title: 'QA Engineer (automatización)',
      description:
        'Diseñar planes de prueba, encontrar y reportar defectos con evidencia y automatizar regresiones end to end con Playwright.',
      level: 'MID',
      stack: ['Playwright', 'Postman', 'Jira'],
      language: 'es',
      category: 'QA',
      template: 'QA',
      challengeMinutes: 60,
      aiAllowed: false,
      status: 'OPEN',
    },
  },
  {
    key: 'product',
    language: 'en',
    input: {
      title: 'Product Manager (B2B SaaS)',
      description:
        'Own discovery and delivery for the recruiter workspace: write user stories, prioritize the backlog and define success metrics.',
      level: 'SENIOR',
      stack: ['Discovery', 'Roadmapping', 'SQL', 'Figma'],
      language: 'en',
      category: 'PRODUCT',
      template: 'PRODUCT',
      challengeMinutes: 60,
      aiAllowed: true,
      status: 'OPEN',
    },
  },
  {
    key: 'audit',
    language: 'es',
    input: {
      title: 'Auditor interno Senior',
      description:
        'Evaluar controles internos de compras y pagos, documentar hallazgos con condición, criterio, causa y efecto, y dar seguimiento.',
      level: 'SENIOR',
      stack: ['NIA', 'COSO', 'Excel', 'Muestreo'],
      language: 'es',
      category: 'AUDIT',
      template: 'AUDIT',
      challengeMinutes: 60,
      aiAllowed: false,
      status: 'OPEN',
    },
  },
  {
    key: 'auditSystems',
    language: 'es',
    input: {
      title: 'Auditor de sistemas',
      description:
        'Revisar accesos, cambios y respaldos de los sistemas financieros y evaluar riesgos de TI frente a COBIT e ISO 27001.',
      level: 'MID',
      stack: ['COBIT', 'ISO 27001', 'SQL'],
      language: 'es',
      category: 'AUDIT',
      template: 'AUDIT',
      challengeMinutes: 60,
      aiAllowed: false,
      status: 'CLOSED',
    },
  },
  {
    key: 'accountant',
    language: 'es',
    input: {
      title: 'Contador general',
      description:
        'Llevar la contabilidad completa de la empresa: cierres mensuales, estados financieros, impuestos y relación con auditores externos.',
      level: 'SENIOR',
      stack: ['NIIF para PYMES', 'Cierre contable', 'IVA', 'Excel'],
      language: 'es',
      category: 'ACCOUNTING',
      template: 'ACCOUNTING',
      challengeMinutes: 60,
      aiAllowed: false,
      status: 'OPEN',
      evaluationMode: 'TECHNICAL_INTERVIEW',
      technicalInterviewQuestions: [
        q(
          '¿Cómo organizas un cierre contable mensual y qué validaciones haces antes de emitir los estados financieros?',
          'Calendario de cierre, conciliaciones, provisiones, revisión de cuentas puente y analítica de variaciones.',
        ),
        q(
          'En una conciliación bancaria aparece una diferencia que no logras explicar. ¿Qué pasos sigues?',
          'Partidas en tránsito, cargos bancarios, errores de registro, cortes de fecha; no forzar el ajuste.',
        ),
        q(
          '¿Cuál es la diferencia entre una provisión y un pasivo contingente según NIIF para PYMES?',
          'Probabilidad de salida de recursos y medición fiable; el contingente solo se revela.',
        ),
        q(
          'Explica cómo registrarías la depreciación de un activo que cambia de vida útil a mitad de año.',
          'Cambio de estimación prospectivo, sin reexpresar periodos anteriores.',
        ),
        q(
          'Un gerente te pide registrar una venta en diciembre aunque la entrega es en enero. ¿Qué haces?',
          'Reconocimiento de ingresos por transferencia de control, ética profesional y comunicación.',
        ),
        q(
          '¿Qué controles pondrías para evitar pagos duplicados a proveedores?',
          'Segregación de funciones, validación de número de factura, maestro de proveedores, revisión antes de pagar.',
        ),
      ],
    },
  },
  {
    key: 'accountingAnalyst',
    language: 'es',
    input: {
      title: 'Analista contable Junior',
      description:
        'Apoyar en conciliaciones bancarias, registro de asientos de ajuste y preparación de anexos para el cierre mensual.',
      level: 'JUNIOR',
      stack: ['Conciliaciones', 'Asientos de ajuste', 'Excel'],
      language: 'es',
      category: 'ACCOUNTING',
      template: 'ACCOUNTING',
      challengeMinutes: 60,
      aiAllowed: false,
      status: 'OPEN',
    },
  },
  {
    key: 'hrbp',
    language: 'es',
    input: {
      title: 'HR Business Partner',
      description:
        'Acompañar a los líderes en selección, desempeño y retención; diseñar planes de desarrollo y manejar casos de relaciones laborales.',
      level: 'MID',
      stack: ['Selección', 'Gestión del desempeño', 'Clima laboral'],
      language: 'es',
      category: 'HR',
      template: 'HR',
      challengeMinutes: 60,
      aiAllowed: false,
      status: 'OPEN',
      evaluationMode: 'TECHNICAL_INTERVIEW',
      technicalInterviewQuestions: [
        q(
          '¿Cómo diseñas un proceso de selección para un puesto que nunca ha existido en la empresa?',
          'Perfil con el líder, competencias, fuentes, entrevistas estructuradas y criterios definidos antes.',
        ),
        q(
          'Un líder quiere despedir a alguien de su equipo por bajo desempeño. ¿Cómo lo acompañas?',
          'Evidencia, plan de mejora documentado, marco legal y comunicación respetuosa.',
        ),
        q(
          '¿Qué indicadores usarías para medir la rotación y cómo actuarías si sube en un área?',
          'Rotación voluntaria vs involuntaria, entrevistas de salida, causas raíz y plan con el área.',
        ),
        q(
          '¿Cómo reduces los sesgos en las entrevistas de tu equipo de reclutamiento?',
          'Entrevistas estructuradas, rúbricas, paneles diversos, calibración.',
        ),
        q(
          'Describe cómo armarías un plan de onboarding para los primeros 90 días.',
          'Objetivos por etapa, mentor, seguimiento del líder y medición al final.',
        ),
      ],
    },
  },
  {
    key: 'recruiter',
    language: 'en',
    input: {
      title: 'Technical Recruiter',
      description:
        'Run full-cycle hiring for engineering roles: sourcing, structured interviews, offers and a great candidate experience.',
      level: 'MID',
      stack: ['Sourcing', 'Structured interviews', 'ATS'],
      language: 'en',
      category: 'HR',
      template: 'HR',
      challengeMinutes: 60,
      aiAllowed: true,
      status: 'OPEN',
    },
  },
];

/**
 * Datos de publicación de cada vacante (página de empleos): mezcla de modalidades, ciudades de
 * Latinoamérica, tipos de contrato y salarios (algunos publicados y otros ocultos) con listas de
 * responsabilidades, requisitos y beneficios. Se aplican con PATCH solo si difieren (idempotente).
 */
const POSTINGS = {
  api: {
    workplaceType: 'REMOTE',
    employmentType: 'FULL_TIME',
    location: { country: 'SV', city: 'San Salvador' },
    salary: { min: 1800, max: 2600, currency: 'USD', period: 'MONTH' },
    showSalary: true,
    responsibilities: [
      'Diseñar y mantener APIs REST con NestJS y PostgreSQL',
      'Escribir pruebas unitarias y de integración para cada cambio',
      'Revisar código del equipo y documentar decisiones técnicas',
    ],
    requirements: [
      '3 años o más con Node.js y TypeScript',
      'SQL sólido y experiencia con Prisma u otro ORM',
      'Nociones de OWASP y autenticación con tokens',
    ],
    benefits: ['Seguro médico privado', 'Horario flexible', 'Presupuesto anual de aprendizaje'],
  },
  fullstack: {
    workplaceType: 'HYBRID',
    employmentType: 'FULL_TIME',
    location: { country: 'MX', city: 'Ciudad de México' },
    salary: { min: 55000, max: 75000, currency: 'MXN', period: 'MONTH' },
    showSalary: false,
    responsibilities: [
      'Ship product features end to end with React, Next.js and Node.js',
      'Own the UI, the API and the tests of the hiring dashboard',
      'Pair with design on accessibility and performance',
    ],
    requirements: [
      '5+ years building web products with TypeScript',
      'Deep React knowledge (server components a plus)',
      'Experience designing REST APIs and relational schemas',
    ],
    benefits: [
      'Two office days a week in Roma Norte',
      'Private health insurance',
      'Yearly hardware budget',
    ],
  },
  devops: {
    workplaceType: 'REMOTE',
    employmentType: 'CONTRACT',
    location: { country: 'CR', city: null },
    salary: null,
    showSalary: false,
    responsibilities: [
      'Automatizar despliegues en Cloud Run con GitHub Actions',
      'Configurar observabilidad y alertas para servicios Node.js',
    ],
    requirements: ['Experiencia con GCP o AWS', 'Docker y Terraform en producción'],
    benefits: ['Contrato de 12 meses renovable', 'Trabajo 100 % remoto'],
  },
  qa: {
    workplaceType: 'HYBRID',
    employmentType: 'FULL_TIME',
    location: { country: 'GT', city: 'Ciudad de Guatemala' },
    salary: { min: 12000, max: 16000, currency: 'GTQ', period: 'MONTH' },
    showSalary: true,
    responsibilities: [
      'Automatizar pruebas end to end con Playwright',
      'Definir la estrategia de calidad junto a producto',
      'Mantener la suite de regresión en el CI',
    ],
    requirements: [
      '2 años automatizando pruebas web',
      'JavaScript o TypeScript',
      'Criterio para priorizar casos de prueba por riesgo',
    ],
    benefits: ['Tres días de oficina en zona 10', 'Seguro médico', 'Bono anual por desempeño'],
  },
  product: {
    workplaceType: 'REMOTE',
    employmentType: 'FULL_TIME',
    location: { country: 'CO', city: 'Bogotá' },
    salary: { min: 3500, max: 4800, currency: 'USD', period: 'MONTH' },
    showSalary: false,
    responsibilities: [
      'Own discovery and the roadmap for the B2B hiring product',
      'Talk to customers every week and turn insights into specs',
      'Define and track product metrics with engineering',
    ],
    requirements: [
      '4+ years as a product manager in B2B SaaS',
      'Comfortable with SQL and product analytics',
      'Fluent English and Spanish',
    ],
    benefits: ['Remote across Latin America', 'Stock options', 'Home office stipend'],
  },
  audit: {
    workplaceType: 'ONSITE',
    employmentType: 'FULL_TIME',
    location: { country: 'SV', city: 'Santa Tecla' },
    salary: { min: 1600, max: 2200, currency: 'USD', period: 'MONTH' },
    showSalary: true,
    responsibilities: [
      'Planificar y ejecutar auditorías internas por procesos',
      'Evaluar controles internos y dar seguimiento a hallazgos',
      'Presentar informes al comité de auditoría',
    ],
    requirements: [
      'Licenciatura en Contaduría Pública',
      '5 años en auditoría interna o externa',
      'Conocimiento de COSO y NIA',
    ],
    benefits: ['Seguro de vida y médico', 'Aguinaldo extendido', 'Parqueo'],
  },
  auditSystems: {
    workplaceType: 'HYBRID',
    employmentType: 'FULL_TIME',
    location: { country: 'CR', city: 'San José' },
    salary: { min: 1500000, max: 2100000, currency: 'CRC', period: 'MONTH' },
    showSalary: false,
    responsibilities: [
      'Auditar controles generales de TI y accesos',
      'Evaluar la seguridad de aplicaciones y bases de datos',
    ],
    requirements: ['Certificación CISA o en curso', 'Experiencia con ISO 27001'],
    benefits: ['Dos días de teletrabajo', 'Capacitación certificada'],
  },
  accountant: {
    workplaceType: 'ONSITE',
    employmentType: 'FULL_TIME',
    location: { country: 'GT', city: 'Quetzaltenango' },
    salary: { min: 9000, max: 12500, currency: 'GTQ', period: 'MONTH' },
    showSalary: true,
    responsibilities: [
      'Llevar la contabilidad general y los cierres mensuales',
      'Preparar estados financieros bajo NIIF',
      'Atender a auditores externos y a la administración tributaria',
    ],
    requirements: [
      'Contador público autorizado',
      '4 años de experiencia en cierres contables',
      'Excel avanzado',
    ],
    benefits: ['Seguro médico', 'Bono 14 y aguinaldo', 'Comedor subsidiado'],
  },
  accountingAnalyst: {
    workplaceType: 'HYBRID',
    employmentType: 'PART_TIME',
    location: { country: 'SV', city: 'San Salvador' },
    salary: { min: 700, max: 900, currency: 'USD', period: 'MONTH' },
    showSalary: true,
    responsibilities: [
      'Registrar facturas y conciliaciones bancarias',
      'Apoyar en la preparación de declaraciones de IVA',
    ],
    requirements: ['Estudiante de último año de Contaduría', 'Manejo de Excel'],
    benefits: ['Horario compatible con estudios', 'Mentoría con el contador general'],
  },
  hrbp: {
    workplaceType: 'ONSITE',
    employmentType: 'FULL_TIME',
    location: { country: 'MX', city: 'Monterrey' },
    salary: { min: 45000, max: 60000, currency: 'MXN', period: 'MONTH' },
    showSalary: false,
    responsibilities: [
      'Acompañar a los líderes en gestión del talento y desempeño',
      'Diseñar planes de desarrollo y sucesión',
      'Gestionar el clima laboral y las relaciones laborales',
    ],
    requirements: [
      'Licenciatura en Psicología o Administración',
      '5 años como HRBP o generalista',
      'Conocimiento de la Ley Federal del Trabajo',
    ],
    benefits: ['Vales de despensa', 'Fondo de ahorro', 'Seguro de gastos médicos mayores'],
  },
  recruiter: {
    workplaceType: 'REMOTE',
    employmentType: 'CONTRACT',
    location: { country: 'GT', city: null },
    salary: null,
    showSalary: false,
    responsibilities: [
      'Source and screen engineering candidates across Latin America',
      'Run structured interviews and keep the pipeline moving',
    ],
    requirements: ['2+ years recruiting software engineers', 'Fluent English'],
    benefits: ['Fully remote', 'Flexible hours'],
  },
};

/** ¿Los datos de publicación de la vacante ya coinciden con los de la semilla? */
/**
 * Todas las filas de una lista paginada por cursor (`{ items, nextCursor }`), con tope de páginas:
 * el seed busca por título o correo para no duplicar al volver a correr.
 */
async function listAll(client, path) {
  const items = [];
  let cursor = null;
  for (let page = 0; page < 50; page += 1) {
    const query = `limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const body = (await client.expect('GET', `${path}?${query}`, [200])).body;
    items.push(...body.items);
    cursor = body.nextCursor ?? null;
    if (cursor === null) break;
  }
  return items;
}

function postingMatches(job, posting) {
  return Object.entries(posting).every(
    ([field, value]) => JSON.stringify(job[field] ?? null) === JSON.stringify(value),
  );
}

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
          name: OWNER_NAME,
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
  const existingJobs = await listAll(owner, `${org}/jobs`);
  const jobs = {};
  for (const job of JOBS) {
    const found = existingJobs.find((j) => j.title === job.input.title);
    jobs[job.key] =
      found ??
      (
        await owner.expect('POST', `${org}/jobs`, [201], {
          json: {
            ...job.input,
            // Se crea abierta y luego se cierra: CLOSED es un estado al que se llega, no de partida.
            status: job.input.status === 'CLOSED' ? 'OPEN' : job.input.status,
            behavioralPersonaId: PERSONAS[job.language].behavioral,
            defensePersonaId: PERSONAS[job.language].defense,
          },
        })
      ).body;
    // Datos de publicación (PATCH solo si difieren: re-ejecutar no cambia nada).
    const posting = POSTINGS[job.key];
    if (posting && !postingMatches(jobs[job.key], posting)) {
      jobs[job.key] = (
        await owner.expect('PATCH', `${org}/jobs/${jobs[job.key].id}`, [200], { json: posting })
      ).body;
    }
    // Estado objetivo de cada vacante (DRAFT, OPEN o CLOSED): así hay de los tres en el demo.
    if (jobs[job.key].status !== job.input.status) {
      jobs[job.key] = (
        await owner.expect('PATCH', `${org}/jobs/${jobs[job.key].id}`, [200], {
          json: { status: job.input.status },
        })
      ).body;
    }
  }

  // 3b. Página de empleos (opcional, SEED_PUBLISH_OPEN=1): publica las vacantes abiertas.
  if (PUBLISH_OPEN) {
    for (const job of Object.values(jobs)) {
      if (job.status === 'OPEN' && !job.published) {
        await owner.expect('POST', `${org}/jobs/${job.id}/publish`, [200], {
          json: { published: true },
        });
        job.published = true;
      }
    }
  }

  // 4. Candidatos (por email) con su CV.
  const existingCandidates = await listAll(owner, `${org}/candidates`);
  const interviews = await listAll(owner, `${org}/interviews`);
  const summary = [];
  for (const [index, c] of CANDIDATES.entries()) {
    const email = alias(OWNER_EMAIL, c.tag);
    let candidate = existingCandidates.find((x) => x.email === email);
    if (!candidate) {
      const form = new FormData();
      form.append('name', c.name);
      form.append('email', email);
      form.append(
        'cv',
        new Blob([await renderHarvardCv(c.cv)], { type: 'application/pdf' }),
        `cv-${c.tag}.pdf`,
      );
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
      .map((j) => `${j.title} [${j.status}${j.published ? ', published' : ''}]`)
      .join(', ')}`,
  );
  console.table(summary);
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : 'unexpected error');
});
