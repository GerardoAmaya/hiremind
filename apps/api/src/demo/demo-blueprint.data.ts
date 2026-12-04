import {
  levelToScore,
  overallGradeScore,
  type BehavioralEvaluation,
  type CandidateProfile,
  type ContractEndpoint,
  type DefenseEvaluation,
  type GradeDiff,
  type GradePartSummary,
  type Language,
  type ReviewDimensionKey,
  type ReviewEvidence,
  type ReviewSeverity,
  type Speaker,
  type StaticPart,
  type TestsPart,
  type UserStory,
} from '@hiremind/shared';

/*
 * F8 · Blueprint de la demo pública: "TechTeam Solutions", una empresa FICTICIA con personas
 * sintéticas (correos @example.com). Es puro y determinista: mismo idioma, mismos datos. Lo usan
 * POST /v1/demo/start (cada visitante recibe su copia efímera) y su test de integridad, que lo
 * valida contra los esquemas compartidos y la verificación anti-alucinación (0 citas descartadas).
 */

export const DEMO_ORG_NAME = 'TechTeam Solutions';
export const DEMO_ORG_SLUG_PREFIX = 'techteam-solutions';
/** Personas globales sembradas por la migración (Lucía conductual y Diego defensa, es/en). */
export const DEMO_PERSONAS = {
  es: {
    behavioral: '00000000-0000-7000-8000-00000000f201',
    defense: '00000000-0000-7000-8000-00000000f203',
  },
  en: {
    behavioral: '00000000-0000-7000-8000-00000000f202',
    defense: '00000000-0000-7000-8000-00000000f204',
  },
} as const;
/** Lo que queda registrado como origen de todo lo "evaluado" en la demo (sin IA real). */
export const DEMO_PROMPT_REF = 'fixture:demo-blueprint';
export const DEMO_BASE_SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
export const DEMO_HEAD_SHA = 'f0e1d2c3b4a5968778695a4b3c2d1e0f98765432';

export type DemoCandidateKey = 'sample' | 'challenge' | 'consented' | 'invited' | 'visitor';

export interface DemoSegment {
  speaker: Speaker;
  text: string;
  startMs: number;
  endMs: number;
}

export interface DemoReviewComment {
  path: string;
  line: number;
  severity: ReviewSeverity;
  dimension: ReviewDimensionKey;
  title: string;
  body: string;
  quote: string;
  suggestion: string | null;
}

export interface DemoDefenseQuestion {
  id: 'q1' | 'q2' | 'q3';
  kind: 'decision' | 'scenario' | 'missing';
  question: string;
  rationale: string;
  keyPoints: string[];
  followUps: string[];
  path: string;
  startLine: number;
  endLine: number;
  quote: string;
}

export interface DemoBlueprint {
  language: Language;
  organizationName: string;
  jobs: {
    open: { title: string; description: string; stack: string[] };
    draft: { title: string; description: string; stack: string[] };
  };
  challenge: {
    title: string;
    businessContext: string;
    stories: UserStory[];
    contract: ContractEndpoint[];
    hiddenTestNames: { storyKey: string; criterionKey: string; name: string }[];
  };
  candidates: Record<DemoCandidateKey, { name: string; email: string; profile: CandidateProfile }>;
  behavioral: { segments: DemoSegment[]; evaluation: BehavioralEvaluation };
  grade: {
    tests: TestsPart;
    staticPart: StaticPart;
    review: {
      summary: string;
      dimensions: {
        key: ReviewDimensionKey;
        level: number;
        rationale: string;
        evidence: ReviewEvidence[];
      }[];
    };
    comments: DemoReviewComment[];
    diff: GradeDiff;
    parts: GradePartSummary[];
    score: number;
  };
  defense: {
    questions: DemoDefenseQuestion[];
    segments: DemoSegment[];
    evaluation: DefenseEvaluation;
  };
}

// ---------------------------------------------------------------------------------------------
// Código entregado por la candidata de ejemplo (el diff y las anclas de la defensa salen de aquí)
// ---------------------------------------------------------------------------------------------

export const DEMO_SERVICE_PATH = 'src/tickets/tickets.service.ts';
export const DEMO_SERVICE_LINES: readonly string[] = [
  "import { Injectable } from '@nestjs/common';",
  "import { z } from 'zod';",
  "import { TicketsRepository } from './tickets.repository';",
  '',
  'export const createTicketSchema = z.object({',
  '  title: z.string().min(3).max(120),',
  "  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),",
  '});',
  '',
  'const SLA_MINUTES = { LOW: 1440, MEDIUM: 480, HIGH: 60 } as const;',
  '',
  '@Injectable()',
  'export class TicketsService {',
  '  constructor(private readonly repo: TicketsRepository) {}',
  '',
  '  async create(input: unknown) {',
  '    const data = createTicketSchema.parse(input);',
  '    const dueAt = new Date(Date.now() + SLA_MINUTES[data.priority] * 60_000);',
  "    return this.repo.insert({ ...data, status: 'OPEN', dueAt });",
  '  }',
  '',
  '  async list(page: number, status?: string) {',
  '    const limit = 20;',
  '    return this.repo.findMany({ status, offset: page * limit, limit });',
  '  }',
  '',
  '  async escalateOverdue(now: Date) {',
  '    const overdue = await this.repo.findOverdue(now);',
  '    for (const ticket of overdue) {',
  '      await this.repo.update(ticket.id, { escalated: true });',
  '    }',
  '    return overdue.length;',
  '  }',
  '}',
];

/** Líneas `start..end` (1-based, inclusivas) del servicio, para los extractos de la defensa. */
export function serviceExcerpt(start: number, end: number): string {
  return DEMO_SERVICE_LINES.slice(start - 1, end).join('\n');
}

function demoDiff(): GradeDiff {
  return {
    baseSha: DEMO_BASE_SHA,
    headSha: DEMO_HEAD_SHA,
    files: [
      {
        path: DEMO_SERVICE_PATH,
        previousPath: null,
        status: 'added',
        additions: DEMO_SERVICE_LINES.length,
        deletions: 0,
        hunks: [
          {
            header: `@@ -0,0 +1,${String(DEMO_SERVICE_LINES.length)} @@`,
            oldStart: 0,
            oldLines: 0,
            newStart: 1,
            newLines: DEMO_SERVICE_LINES.length,
            lines: DEMO_SERVICE_LINES.map((text, i) => ({
              kind: 'add' as const,
              oldLine: null,
              newLine: i + 1,
              text,
            })),
          },
        ],
        truncated: false,
      },
    ],
    omitted: [{ path: 'pnpm-lock.yaml', reason: 'lockfile' }],
    truncated: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Textos por idioma
// ---------------------------------------------------------------------------------------------

type Line = [Speaker, string];

/** Tiempos deterministas: cada segmento dura 6 s más 50 ms por carácter. */
function timeline(lines: readonly Line[]): DemoSegment[] {
  let cursor = 1_000;
  return lines.map(([speaker, text]) => {
    const duration = 6_000 + text.length * 50;
    const segment = { speaker, text, startMs: cursor, endMs: cursor + duration };
    cursor += duration + 800;
    return segment;
  });
}

const STACK = ['TypeScript', 'NestJS', 'PostgreSQL', 'Docker'];

interface Copy {
  openJob: { title: string; description: string };
  draftJob: { title: string; description: string };
  challengeTitle: string;
  businessContext: string;
  stories: UserStory[];
  contractSummaries: [string, string, string];
  visitorName: string;
  profileSummary: (role: string) => string;
  roles: Record<Exclude<DemoCandidateKey, 'visitor'>, string>;
  behavioral: Line[];
  behavioralEval: {
    rationales: [string, string, string, string, string];
    questions: [string, string];
    strengths: string[];
    concerns: string[];
    summary: string;
  };
  /** Citas textuales (palabras completas) de los segmentos del candidato, por competencia. */
  behavioralQuotes: [string, string, string, string, string];
  review: { summary: string; rationales: Record<ReviewDimensionKey, string> };
  comments: { title: string; body: string; suggestion: string | null }[];
  staticNotes: [string, string, string, string, string, string];
  defenseQuestions: {
    question: string;
    rationale: string;
    keyPoints: string[];
    followUps: string[];
  }[];
  defense: Line[];
  defenseQuotes: { q1: [string, string]; q2: [string, string]; q3: [string, string] };
  defenseEval: {
    summaries: [string, string, string];
    rationale: string;
    strengths: string[];
    concerns: string[];
    summary: string;
  };
}

const ES: Copy = {
  openJob: {
    title: 'Backend Engineer · API de tickets',
    description:
      'En TechTeam Solutions construimos la plataforma de soporte de nuestros clientes. Buscamos una persona backend que diseñe y mantenga APIs REST con NestJS y PostgreSQL, con foco en calidad, pruebas y buenas prácticas de seguridad.',
  },
  draftJob: {
    title: 'Fullstack Engineer · Portal de clientes',
    description:
      'Borrador: persona fullstack para el portal de autoservicio de TechTeam Solutions (Next.js y NestJS). Aún sin publicar.',
  },
  challengeTitle: 'API de tickets de soporte con SLA',
  businessContext:
    'TechTeam Solutions atiende a cientos de clientes que reportan incidencias. El equipo necesita una API para registrar tickets, consultarlos con filtros y escalar automáticamente los que superan su SLA según la prioridad.',
  stories: [
    {
      key: 'HU-1',
      title: 'Crear un ticket',
      narrative:
        'Como agente de soporte quiero registrar un ticket con título y prioridad para dar seguimiento a la incidencia del cliente.',
      difficulty: 'EASY',
      criteria: [
        {
          key: 'AC-1',
          given: 'un título válido y una prioridad HIGH',
          when: 'envío POST /tickets',
          then: 'recibo 201 con el ticket en estado OPEN y su fecha límite de SLA',
        },
        {
          key: 'AC-2',
          given: 'un título de menos de 3 caracteres',
          when: 'envío POST /tickets',
          then: 'recibo 400 con el detalle del campo inválido',
        },
      ],
    },
    {
      key: 'HU-2',
      title: 'Listar tickets con filtros',
      narrative:
        'Como líder de soporte quiero listar los tickets por estado y de forma paginada para priorizar el trabajo del día.',
      difficulty: 'MEDIUM',
      criteria: [
        {
          key: 'AC-1',
          given: 'tickets en varios estados',
          when: 'consulto GET /tickets?status=OPEN',
          then: 'solo recibo los tickets abiertos, de 20 en 20',
        },
        {
          key: 'AC-2',
          given: 'una página negativa',
          when: 'consulto GET /tickets?page=-1',
          then: 'recibo 400',
        },
      ],
    },
    {
      key: 'HU-3',
      title: 'Escalar tickets vencidos',
      narrative:
        'Como gerente quiero que los tickets que superan su SLA se marquen como escalados para atenderlos primero.',
      difficulty: 'OPEN',
      criteria: [
        {
          key: 'AC-1',
          given: 'tickets cuyo SLA ya venció',
          when: 'se ejecuta el escalamiento',
          then: 'quedan marcados como escalados y se informa cuántos fueron',
        },
      ],
    },
  ],
  contractSummaries: [
    'Crea un ticket con título y prioridad',
    'Lista tickets filtrados por estado, paginados',
    'Escala los tickets con SLA vencido',
  ],
  visitorName: 'Tú (visitante de la demo)',
  profileSummary: (role) =>
    `Perfil ficticio de la demo de TechTeam Solutions (${role}). Generado sin IA ni datos reales.`,
  roles: {
    sample: 'Backend developer',
    challenge: 'Desarrollador full stack',
    consented: 'Ingeniera de software',
    invited: 'Desarrollador backend junior',
  },
  behavioral: [
    [
      'interviewer',
      'Hola, soy Lucía. Cuéntame de una vez en la que tuviste que resolver un problema urgente en producción.',
    ],
    [
      'candidate',
      'En mi trabajo anterior la API de pagos empezó a responder lento un viernes por la tarde. Revisé las métricas y vi que una consulta sin índice bloqueaba la tabla de órdenes.',
    ],
    ['interviewer', '¿Qué hiciste después y cómo lo comunicaste?'],
    [
      'candidate',
      'Avisé en el canal del equipo con un resumen corto y propuse crear el índice en caliente. Coordiné con la persona de guardia y lo aplicamos en quince minutos.',
    ],
    ['interviewer', '¿Cuál fue el resultado?'],
    [
      'candidate',
      'La latencia bajó de dos segundos a ochenta milisegundos y escribí un postmortem para agregar revisión de planes de consulta en los PR.',
    ],
    ['interviewer', 'Háblame de un desacuerdo con alguien de tu equipo.'],
    [
      'candidate',
      'Una compañera quería reescribir el módulo de facturación desde cero. Yo prefería migrarlo por partes, así que armamos una tabla con riesgos y costos y elegimos juntos un plan intermedio.',
    ],
    ['interviewer', '¿Y cuando te tocó aprender algo nuevo rápido?'],
    [
      'candidate',
      'Tuve que aprender Kubernetes en dos semanas para mover nuestros servicios. Hice un laboratorio pequeño, documenté los pasos y luego se los enseñé al resto del equipo.',
    ],
    ['interviewer', 'Gracias, eso es todo por esta ronda.'],
  ],
  behavioralQuotes: [
    'Avisé en el canal del equipo con un resumen corto',
    'escribí un postmortem para agregar revisión de planes de consulta en los PR',
    'armamos una tabla con riesgos y costos y elegimos juntos un plan intermedio',
    'vi que una consulta sin índice bloqueaba la tabla de órdenes',
    'Hice un laboratorio pequeño, documenté los pasos',
  ],
  behavioralEval: {
    rationales: [
      'Comunica el incidente de forma breve y oportuna al equipo.',
      'Se hace cargo del problema y además previene que se repita.',
      'Resuelve el desacuerdo con datos y una decisión compartida.',
      'Diagnostica la causa raíz a partir de métricas antes de actuar.',
      'Aprende una tecnología nueva con un método propio y lo comparte.',
    ],
    questions: ['Problema urgente en producción', 'Desacuerdo con el equipo'],
    strengths: [
      'Diagnóstico con datos antes de actuar.',
      'Cierra los incidentes con aprendizajes para el equipo.',
    ],
    concerns: ['Poca mención de métricas de negocio en sus resultados.'],
    summary:
      'Valeria responde con historias STAR completas y concretas. Destaca en responsabilidad y en diagnóstico; colabora con datos para resolver desacuerdos.',
  },
  review: {
    summary:
      'Implementación clara y bien organizada. La validación de la creación es sólida, pero el listado no valida la página ni el estado y el escalamiento hace una actualización por ticket.',
    rationales: {
      story_compliance: 'Cubre las tres historias; HU-2 falla el criterio de página negativa.',
      architecture: 'Servicio y repositorio separados; el escalamiento tiene un patrón N+1.',
      validation_errors: 'Valida la creación con Zod, pero no el listado.',
      security: 'Sin secretos ni consultas armadas a mano; falta acotar el tamaño de página.',
      readability: 'Nombres claros y funciones cortas.',
      tests: 'Pruebas para la creación; faltan para el escalamiento.',
      git_hygiene: 'Commits pequeños, casi todos con Conventional Commits.',
    },
  },
  comments: [
    {
      title: 'El estado del listado no se valida',
      body: 'status llega como texto libre y pasa directo al repositorio. Conviene validarlo contra el enum de estados y responder 400 si no existe.',
      suggestion: "z.enum(['OPEN', 'IN_PROGRESS', 'CLOSED']).optional()",
    },
    {
      title: 'Página sin límites',
      body: 'Una página negativa o enorme produce un offset inválido. Valida page con un mínimo de 0 y un máximo razonable (HU-2 AC-2).',
      suggestion: 'z.coerce.number().int().min(0).max(500)',
    },
    {
      title: 'Una actualización por ticket (N+1)',
      body: 'Con miles de tickets vencidos el escalamiento hace miles de consultas. Una actualización en bloque por ids, en lotes, escala mejor.',
      suggestion: null,
    },
  ],
  staticNotes: [
    'tsc sin errores en modo estricto',
    'ESLint sin errores, 2 advertencias',
    '4 pruebas propias pasan',
    'Sin secretos detectados',
    'Sin vulnerabilidades altas',
    '9 commits, 78 % con Conventional Commits',
  ],
  defenseQuestions: [
    {
      question:
        'En create validas la entrada con Zod dentro del servicio. ¿Por qué ahí y no en el controlador?',
      rationale: 'Verifica que la decisión de dónde validar sea consciente.',
      keyPoints: [
        'Reutilizar la validación fuera de HTTP',
        'Alternativa: pipe de validación en el controlador',
      ],
      followUps: ['¿Qué cambiarías si solo existiera la entrada HTTP?'],
    },
    {
      question: 'Imagina que hay diez mil tickets vencidos. ¿Qué pasa con escalateOverdue?',
      rationale: 'Explora si entiende el costo del patrón N+1 del escalamiento.',
      keyPoints: ['Evitar N+1 con una actualización en bloque', 'Procesar por lotes'],
      followUps: ['¿Cómo evitarías escalar dos veces el mismo ticket?'],
    },
    {
      question: 'En list, ¿qué pasa si alguien manda una página negativa o un estado inventado?',
      rationale: 'El listado no valida sus parámetros: ¿lo detecta y sabe cómo corregirlo?',
      keyPoints: ['Validar page con límites', 'Validar status contra el enum'],
      followUps: [],
    },
  ],
  defense: [
    [
      'interviewer',
      'Hola, soy Diego. En create validas la entrada con Zod dentro del servicio. ¿Por qué ahí y no en el controlador?',
    ],
    [
      'candidate',
      'Lo puse en el servicio para que cualquier entrada, venga del controlador o de un job, pase por la misma validación. Si fuera solo HTTP usaría un pipe en el controlador.',
    ],
    ['interviewer', 'Imagina que hay diez mil tickets vencidos. ¿Qué pasa con escalateOverdue?'],
    [
      'candidate',
      'Haría diez mil updates uno por uno y sería lento. Lo cambiaría por un updateMany con los ids y lo procesaría en lotes de quinientos.',
    ],
    [
      'interviewer',
      'En list, ¿qué pasa si alguien manda una página negativa o un estado inventado?',
    ],
    [
      'candidate',
      'Ahí me faltó validar. Agregaría un esquema para page con mínimo cero y máximo razonable, y validaría status contra el enum de estados.',
    ],
    ['interviewer', 'Gracias, terminamos.'],
  ],
  defenseQuotes: {
    q1: ['pase por la misma validación', 'Si fuera solo HTTP usaría un pipe en el controlador'],
    q2: ['Lo cambiaría por un updateMany con los ids', 'lo procesaría en lotes de quinientos'],
    q3: [
      'Agregaría un esquema para page con mínimo cero y máximo razonable',
      'validaría status contra el enum de estados',
    ],
  },
  defenseEval: {
    summaries: [
      'Explica con criterio por qué valida en el servicio y conoce la alternativa.',
      'Reconoce el N+1 y propone una actualización en bloque por lotes.',
      'Admite la falta de validación y propone la corrección correcta.',
    ],
    rationale: 'Respuesta concreta y anclada a su propio código.',
    strengths: ['Defiende sus decisiones con argumentos.', 'Reconoce sus omisiones sin rodeos.'],
    concerns: ['No mencionó idempotencia en el escalamiento.'],
    summary:
      'Valeria entiende su código: explica las decisiones, detecta el costo del escalamiento y corrige la validación faltante.',
  },
};

const EN: Copy = {
  openJob: {
    title: 'Backend Engineer · Ticketing API',
    description:
      'At TechTeam Solutions we build the support platform our customers rely on. We are looking for a backend engineer to design and maintain REST APIs with NestJS and PostgreSQL, focused on quality, testing and secure practices.',
  },
  draftJob: {
    title: 'Fullstack Engineer · Customer portal',
    description:
      'Draft: fullstack engineer for the TechTeam Solutions self-service portal (Next.js and NestJS). Not published yet.',
  },
  challengeTitle: 'Support ticket API with SLA',
  businessContext:
    'TechTeam Solutions serves hundreds of customers who report incidents. The team needs an API to record tickets, query them with filters and automatically escalate the ones that exceed their SLA based on priority.',
  stories: [
    {
      key: 'HU-1',
      title: 'Create a ticket',
      narrative:
        'As a support agent I want to record a ticket with a title and a priority so I can follow up on the customer incident.',
      difficulty: 'EASY',
      criteria: [
        {
          key: 'AC-1',
          given: 'a valid title and a HIGH priority',
          when: 'I send POST /tickets',
          then: 'I get 201 with the ticket in OPEN status and its SLA due date',
        },
        {
          key: 'AC-2',
          given: 'a title shorter than 3 characters',
          when: 'I send POST /tickets',
          then: 'I get 400 with the invalid field details',
        },
      ],
    },
    {
      key: 'HU-2',
      title: 'List tickets with filters',
      narrative:
        'As a support lead I want to list tickets by status, paginated, so I can prioritise the work of the day.',
      difficulty: 'MEDIUM',
      criteria: [
        {
          key: 'AC-1',
          given: 'tickets in several statuses',
          when: 'I call GET /tickets?status=OPEN',
          then: 'I only get open tickets, 20 at a time',
        },
        {
          key: 'AC-2',
          given: 'a negative page',
          when: 'I call GET /tickets?page=-1',
          then: 'I get 400',
        },
      ],
    },
    {
      key: 'HU-3',
      title: 'Escalate overdue tickets',
      narrative:
        'As a manager I want tickets that exceed their SLA to be flagged as escalated so they are handled first.',
      difficulty: 'OPEN',
      criteria: [
        {
          key: 'AC-1',
          given: 'tickets whose SLA already expired',
          when: 'the escalation runs',
          then: 'they are flagged as escalated and the count is reported',
        },
      ],
    },
  ],
  contractSummaries: [
    'Creates a ticket with a title and a priority',
    'Lists tickets filtered by status, paginated',
    'Escalates tickets whose SLA expired',
  ],
  visitorName: 'You (demo visitor)',
  profileSummary: (role) =>
    `Fictional TechTeam Solutions demo profile (${role}). Generated without AI or real data.`,
  roles: {
    sample: 'Backend developer',
    challenge: 'Full stack developer',
    consented: 'Software engineer',
    invited: 'Junior backend developer',
  },
  behavioral: [
    [
      'interviewer',
      "Hi, I'm Lucy. Tell me about a time you had to fix an urgent problem in production.",
    ],
    [
      'candidate',
      'At my previous job the payments API started responding slowly on a Friday afternoon. I checked the metrics and saw that a query without an index was locking the orders table.',
    ],
    ['interviewer', 'What did you do next and how did you communicate it?'],
    [
      'candidate',
      'I posted a short summary in the team channel and proposed creating the index online. I coordinated with the on-call engineer and we applied it in fifteen minutes.',
    ],
    ['interviewer', 'What was the outcome?'],
    [
      'candidate',
      'Latency dropped from two seconds to eighty milliseconds and I wrote a postmortem to add query plan reviews to our pull requests.',
    ],
    ['interviewer', 'Tell me about a disagreement with someone on your team.'],
    [
      'candidate',
      'A teammate wanted to rewrite the billing module from scratch. I preferred migrating it in parts, so we built a table with risks and costs and chose a middle-ground plan together.',
    ],
    ['interviewer', 'And when you had to learn something new quickly?'],
    [
      'candidate',
      'I had to learn Kubernetes in two weeks to move our services. I built a small lab, documented the steps and then taught them to the rest of the team.',
    ],
    ['interviewer', "Thanks, that's all for this round."],
  ],
  behavioralQuotes: [
    'I posted a short summary in the team channel',
    'I wrote a postmortem to add query plan reviews to our pull requests',
    'we built a table with risks and costs and chose a middle-ground plan together',
    'saw that a query without an index was locking the orders table',
    'I built a small lab, documented the steps',
  ],
  behavioralEval: {
    rationales: [
      'Communicates the incident to the team briefly and on time.',
      'Owns the problem and also prevents it from happening again.',
      'Resolves the disagreement with data and a shared decision.',
      'Diagnoses the root cause from metrics before acting.',
      'Learns a new technology with a method of their own and shares it.',
    ],
    questions: ['Urgent production problem', 'Disagreement with the team'],
    strengths: [
      'Diagnoses with data before acting.',
      'Closes incidents with learnings for the team.',
    ],
    concerns: ['Little mention of business metrics in the results.'],
    summary:
      'Valeria answers with complete, concrete STAR stories. She stands out in ownership and diagnosis, and uses data to resolve disagreements.',
  },
  review: {
    summary:
      'Clear, well organised implementation. Ticket creation is validated properly, but the list endpoint validates neither page nor status, and escalation issues one update per ticket.',
    rationales: {
      story_compliance: 'Covers the three stories; HU-2 fails the negative page criterion.',
      architecture: 'Service and repository are separated; escalation has an N+1 pattern.',
      validation_errors: 'Creation is validated with Zod, the list endpoint is not.',
      security: 'No secrets or hand-built queries; page size should be bounded.',
      readability: 'Clear names and short functions.',
      tests: 'Tests for creation; escalation is untested.',
      git_hygiene: 'Small commits, most of them using Conventional Commits.',
    },
  },
  comments: [
    {
      title: 'List status is not validated',
      body: 'status arrives as free text and goes straight to the repository. Validate it against the status enum and answer 400 when it does not exist.',
      suggestion: "z.enum(['OPEN', 'IN_PROGRESS', 'CLOSED']).optional()",
    },
    {
      title: 'Unbounded page',
      body: 'A negative or huge page produces an invalid offset. Validate page with a minimum of 0 and a sensible maximum (HU-2 AC-2).',
      suggestion: 'z.coerce.number().int().min(0).max(500)',
    },
    {
      title: 'One update per ticket (N+1)',
      body: 'With thousands of overdue tickets the escalation runs thousands of queries. A bulk update by ids, in batches, scales better.',
      suggestion: null,
    },
  ],
  staticNotes: [
    'tsc passes in strict mode',
    'ESLint passes, 2 warnings',
    '4 own tests pass',
    'No secrets detected',
    'No high vulnerabilities',
    '9 commits, 78% use Conventional Commits',
  ],
  defenseQuestions: [
    {
      question:
        'In create you validate the input with Zod inside the service. Why there and not in the controller?',
      rationale: 'Checks that the choice of where to validate is deliberate.',
      keyPoints: [
        'Reuse validation outside HTTP',
        'Alternative: a validation pipe in the controller',
      ],
      followUps: ['What would you change if HTTP were the only entry point?'],
    },
    {
      question:
        'Imagine there are ten thousand overdue tickets. What happens with escalateOverdue?',
      rationale: 'Explores whether they understand the cost of the N+1 escalation pattern.',
      keyPoints: ['Avoid N+1 with a bulk update', 'Process in batches'],
      followUps: ['How would you avoid escalating the same ticket twice?'],
    },
    {
      question: 'In list, what happens if someone sends a negative page or a made-up status?',
      rationale: 'The list endpoint does not validate its parameters: do they notice and fix it?',
      keyPoints: ['Validate page with bounds', 'Validate status against the enum'],
      followUps: [],
    },
  ],
  defense: [
    [
      'interviewer',
      "Hi, I'm Diego. In create you validate the input with Zod inside the service. Why there and not in the controller?",
    ],
    [
      'candidate',
      'I put it in the service so any input, whether it comes from the controller or from a job, goes through the same validation. If it were HTTP only I would use a pipe in the controller.',
    ],
    [
      'interviewer',
      'Imagine there are ten thousand overdue tickets. What happens with escalateOverdue?',
    ],
    [
      'candidate',
      'It would run ten thousand updates one by one and it would be slow. I would change it to an updateMany with the ids and process it in batches of five hundred.',
    ],
    ['interviewer', 'In list, what happens if someone sends a negative page or a made-up status?'],
    [
      'candidate',
      'I missed the validation there. I would add a schema for page with a minimum of zero and a sensible maximum, and validate status against the status enum.',
    ],
    ['interviewer', "Thanks, we're done."],
  ],
  defenseQuotes: {
    q1: [
      'goes through the same validation',
      'If it were HTTP only I would use a pipe in the controller',
    ],
    q2: ['change it to an updateMany with the ids', 'process it in batches of five hundred'],
    q3: [
      'add a schema for page with a minimum of zero and a sensible maximum',
      'validate status against the status enum',
    ],
  },
  defenseEval: {
    summaries: [
      'Explains why validation lives in the service and knows the alternative.',
      'Spots the N+1 and proposes a batched bulk update.',
      'Admits the missing validation and proposes the right fix.',
    ],
    rationale: 'Concrete answer anchored to their own code.',
    strengths: ['Defends decisions with arguments.', 'Owns omissions plainly.'],
    concerns: ['Did not mention idempotency for the escalation.'],
    summary:
      'Valeria understands her code: she explains her decisions, spots the cost of the escalation and fixes the missing validation.',
  },
};

const COPY: Record<Language, Copy> = { es: ES, en: EN };

const CANDIDATE_PEOPLE: Record<
  Exclude<DemoCandidateKey, 'visitor'>,
  { name: string; email: string }
> = {
  sample: { name: 'Valeria Ortiz', email: 'valeria.ortiz@example.com' },
  challenge: { name: 'Martín Rojas', email: 'martin.rojas@example.com' },
  consented: { name: 'Sofía Herrera', email: 'sofia.herrera@example.com' },
  invited: { name: 'Andrés Molina', email: 'andres.molina@example.com' },
};

function profile(copy: Copy, role: string, years: number): CandidateProfile {
  return {
    headline: `${role} · TypeScript / Node.js`,
    yearsOfExperience: years,
    seniority: years >= 6 ? 'SENIOR' : years >= 3 ? 'MID' : 'JUNIOR',
    skills: ['TypeScript', 'Node.js', 'NestJS', 'PostgreSQL', 'Docker'],
    languages: ['es', 'en'],
    experience: [
      {
        company: 'Example Corp (fictional)',
        role,
        years,
        highlights: [copy.profileSummary(role)],
      },
    ],
    summary: copy.profileSummary(role),
  };
}

/** Índice del primer segmento del candidato que contiene la cita (o -1). */
function segmentWith(segments: readonly DemoSegment[], quote: string): number {
  const needle = quote.toLowerCase();
  return segments.findIndex(
    (s) => s.speaker === 'candidate' && s.text.toLowerCase().includes(needle),
  );
}

function evidence(segments: readonly DemoSegment[], quote: string) {
  return { segmentIndex: segmentWith(segments, quote), quote };
}

/** Línea (1-based) del servicio que contiene el texto. */
export function serviceLineOf(text: string): number {
  return DEMO_SERVICE_LINES.findIndex((l) => l.includes(text)) + 1;
}

export function buildDemoBlueprint(language: Language): DemoBlueprint {
  const t = COPY[language];
  const behavioralSegments = timeline(t.behavioral);
  const defenseSegments = timeline(t.defense);
  const competencyKeys = [
    'communication',
    'ownership',
    'collaboration',
    'problem_solving',
    'adaptability',
  ] as const;
  const competencyScores = [4, 5, 4, 4, 4] as const;

  const behavioralEvaluation: BehavioralEvaluation = {
    competencies: competencyKeys.map((key, i) => ({
      key,
      score: competencyScores[i] ?? 3,
      rationale: t.behavioralEval.rationales[i] ?? '',
      evidence: [evidence(behavioralSegments, t.behavioralQuotes[i] ?? '')],
    })),
    stories: [
      {
        question: t.behavioralEval.questions[0],
        situation: t.behavioral[1]?.[1] ?? '',
        task: t.behavioralQuotes[3],
        action: t.behavioral[3]?.[1] ?? '',
        result: t.behavioral[5]?.[1] ?? '',
        completeness: 1,
        evidence: [
          evidence(behavioralSegments, t.behavioralQuotes[3]),
          evidence(behavioralSegments, t.behavioralQuotes[1]),
        ],
      },
      {
        question: t.behavioralEval.questions[1],
        situation: t.behavioral[7]?.[1] ?? '',
        task: '',
        action: t.behavioralQuotes[2],
        result: '',
        completeness: 0.75,
        evidence: [evidence(behavioralSegments, t.behavioralQuotes[2])],
      },
    ],
    strengths: t.behavioralEval.strengths,
    concerns: t.behavioralEval.concerns,
    summary: t.behavioralEval.summary,
    recommendation: 'yes',
  };

  // ---- Calificación del reto (tests ocultos, code review y señales estáticas) ----
  const testRows: { story: string; criterion: string; name: string; passed: boolean }[] = [
    { story: 'HU-1', criterion: 'AC-1', name: 'creates a HIGH ticket with its SLA', passed: true },
    { story: 'HU-1', criterion: 'AC-1', name: 'stores the ticket as OPEN', passed: true },
    { story: 'HU-1', criterion: 'AC-2', name: 'rejects a short title with 400', passed: true },
    {
      story: 'HU-1',
      criterion: 'AC-2',
      name: 'rejects an unknown priority with 400',
      passed: true,
    },
    { story: 'HU-2', criterion: 'AC-1', name: 'filters tickets by status', passed: true },
    { story: 'HU-2', criterion: 'AC-1', name: 'paginates 20 tickets per page', passed: true },
    { story: 'HU-2', criterion: 'AC-2', name: 'rejects a negative page with 400', passed: false },
    { story: 'HU-2', criterion: 'AC-2', name: 'rejects an unknown status with 400', passed: false },
    { story: 'HU-3', criterion: 'AC-1', name: 'escalates overdue tickets', passed: true },
    { story: 'HU-3', criterion: 'AC-1', name: 'reports the escalated count', passed: true },
    { story: 'HU-3', criterion: 'AC-1', name: 'ignores tickets within their SLA', passed: true },
    { story: 'HU-3', criterion: 'AC-1', name: 'does not escalate closed tickets', passed: true },
  ];
  const fullName = (r: (typeof testRows)[number]) => `[${r.story}][${r.criterion}] ${r.name}`;
  const ratio = (passed: number, total: number) => Math.round((passed / total) * 1000) / 1000;
  const tests: TestsPart = {
    runId: null,
    outcome: 'completed',
    errorCode: null,
    passed: testRows.filter((r) => r.passed).length,
    failed: testRows.filter((r) => !r.passed).length,
    total: testRows.length,
    durationMs: 18_420,
    stories: t.stories.map((story) => {
      const rows = testRows.filter((r) => r.story === story.key);
      const passed = rows.filter((r) => r.passed).length;
      return {
        storyKey: story.key,
        title: story.title,
        passed,
        total: rows.length,
        ratio: ratio(passed, rows.length),
        status: passed === rows.length ? 'complete' : passed === 0 ? 'failed' : 'partial',
        criteria: story.criteria.map((criterion) => {
          const cRows = rows.filter((r) => r.criterion === criterion.key);
          const cPassed = cRows.filter((r) => r.passed).length;
          return {
            criterionKey: criterion.key,
            passed: cPassed,
            total: cRows.length,
            ratio: ratio(cPassed, cRows.length),
            tests: cRows.map((r) => ({
              name: fullName(r),
              status: r.passed ? ('passed' as const) : ('failed' as const),
              ...(r.passed ? {} : { message: 'expected 400, received 200' }),
            })),
          };
        }),
      };
    }),
    missing: [],
  };

  const breakdownKeys = ['typescript', 'eslint', 'tests', 'secrets', 'audit', 'git'] as const;
  const breakdownScores = [1, 0.9, 0.7, 1, 1, 0.8] as const;
  const staticPart: StaticPart = {
    signals: null,
    commits: {
      count: 9,
      conventionalRatio: 0.78,
      vagueMessages: 1,
      largeCommits: 0,
      spanMinutes: 52,
    },
    breakdown: breakdownKeys.map((key, i) => ({
      key,
      score: breakdownScores[i] ?? 0,
      note: t.staticNotes[i] ?? '',
    })),
  };

  const lineStatus = serviceLineOf('async list(page: number, status?: string)');
  const lineOffset = serviceLineOf('offset: page * limit');
  const lineLoop = serviceLineOf('for (const ticket of overdue)');
  const lineParse = serviceLineOf('createTicketSchema.parse(input)');
  const lineEscalate = serviceLineOf('async escalateOverdue(now: Date)');
  const commentSpecs: Omit<DemoReviewComment, 'title' | 'body' | 'suggestion'>[] = [
    {
      path: DEMO_SERVICE_PATH,
      line: lineStatus,
      severity: 'MEDIUM',
      dimension: 'validation_errors',
      quote: 'status?: string',
    },
    {
      path: DEMO_SERVICE_PATH,
      line: lineOffset,
      severity: 'MEDIUM',
      dimension: 'story_compliance',
      quote: 'offset: page * limit',
    },
    {
      path: DEMO_SERVICE_PATH,
      line: lineLoop,
      severity: 'LOW',
      dimension: 'architecture',
      quote: 'for (const ticket of overdue)',
    },
  ];
  const comments: DemoReviewComment[] = commentSpecs.map((spec, i) => ({
    ...spec,
    title: t.comments[i]?.title ?? '',
    body: t.comments[i]?.body ?? '',
    suggestion: t.comments[i]?.suggestion ?? null,
  }));

  const code = (line: number, quote: string): ReviewEvidence => ({
    kind: 'code',
    path: DEMO_SERVICE_PATH,
    line,
    quote,
  });
  const dimensionLevels: Record<ReviewDimensionKey, number> = {
    story_compliance: 3,
    architecture: 3,
    validation_errors: 2,
    security: 3,
    readability: 4,
    tests: 2,
    git_hygiene: 3,
  };
  const dimensionEvidence: Record<ReviewDimensionKey, ReviewEvidence[]> = {
    story_compliance: [code(lineOffset, 'offset: page * limit')],
    architecture: [code(lineLoop, 'for (const ticket of overdue)')],
    validation_errors: [
      code(lineParse, 'createTicketSchema.parse(input)'),
      code(lineStatus, 'status?: string'),
    ],
    security: [code(lineOffset, 'offset: page * limit')],
    readability: [code(lineEscalate, 'async escalateOverdue(now: Date)')],
    tests: [{ kind: 'test', name: '[HU-2][AC-2] rejects a negative page with 400' }],
    git_hygiene: [
      { kind: 'commit', sha: DEMO_HEAD_SHA.slice(0, 7), quote: 'feat: escalate overdue tickets' },
    ],
  };
  const dimensionKeys = Object.keys(dimensionLevels) as ReviewDimensionKey[];
  const dimensions = dimensionKeys.map((key) => ({
    key,
    level: dimensionLevels[key],
    rationale: t.review.rationales[key],
    evidence: dimensionEvidence[key],
  }));

  const testsScore = Math.round((tests.passed / tests.total) * 1000) / 10;
  const reviewScore =
    Math.round(
      (dimensions.reduce((sum, d) => sum + levelToScore(d.level), 0) / dimensions.length) * 10,
    ) / 10;
  const staticScore =
    Math.round(
      (staticPart.breakdown.reduce((sum, b) => sum + b.score, 0) / staticPart.breakdown.length) *
        1000,
    ) / 10;
  const parts: GradePartSummary[] = [
    { key: 'tests', weight: 60, score: testsScore, status: 'ok' },
    { key: 'review', weight: 25, score: reviewScore, status: 'ok' },
    { key: 'static', weight: 15, score: staticScore, status: 'ok' },
  ];

  // ---- Defensa ----
  const anchorRanges: [number, number][] = [
    [serviceLineOf('async create(input: unknown)'), serviceLineOf("status: 'OPEN', dueAt")],
    [lineEscalate, serviceLineOf('return overdue.length')],
    [lineStatus, lineOffset],
  ];
  const anchorQuotes = [
    'createTicketSchema.parse(input)',
    'await this.repo.update(ticket.id, { escalated: true });',
    'offset: page * limit',
  ];
  const kinds = ['decision', 'scenario', 'missing'] as const;
  const ids = ['q1', 'q2', 'q3'] as const;
  const questions: DemoDefenseQuestion[] = ids.map((id, i) => {
    const q = t.defenseQuestions[i];
    const range = anchorRanges[i] ?? [1, 1];
    return {
      id,
      kind: kinds[i] ?? 'decision',
      question: q?.question ?? '',
      rationale: q?.rationale ?? '',
      keyPoints: q?.keyPoints ?? [],
      followUps: q?.followUps ?? [],
      path: DEMO_SERVICE_PATH,
      startLine: range[0],
      endLine: range[1],
      quote: anchorQuotes[i] ?? '',
    };
  });
  const quoteSets = [t.defenseQuotes.q1, t.defenseQuotes.q2, t.defenseQuotes.q3];
  const scores = [
    [4, 4, 4],
    [4, 5, 4],
    [3, 4, 4],
  ] as const;
  const defenseEvaluation: DefenseEvaluation = {
    questions: ids.map((id, i) => {
      const [first, second] = quoteSets[i] ?? ['', ''];
      const ev = evidence(defenseSegments, first);
      const s = scores[i] ?? [3, 3, 3];
      const dim = (score: number) => ({
        score,
        rationale: t.defenseEval.rationale,
        evidence: [ev],
      });
      return {
        questionId: id,
        asked: true,
        honestUnknown: false,
        keyPoints: [
          { index: 0, covered: true, evidence: [ev] },
          { index: 1, covered: true, evidence: [evidence(defenseSegments, second)] },
        ],
        understanding: dim(s[0]),
        communication: dim(s[1]),
        coherence: dim(s[2]),
        summary: t.defenseEval.summaries[i] ?? '',
      };
    }),
    strengths: t.defenseEval.strengths,
    concerns: t.defenseEval.concerns,
    summary: t.defenseEval.summary,
    recommendation: 'yes',
  };

  const people = Object.fromEntries(
    (Object.keys(CANDIDATE_PEOPLE) as Exclude<DemoCandidateKey, 'visitor'>[]).map((key, i) => [
      key,
      {
        ...CANDIDATE_PEOPLE[key],
        profile: profile(t, t.roles[key], [5, 4, 7, 1][i] ?? 3),
      },
    ]),
  ) as Record<Exclude<DemoCandidateKey, 'visitor'>, DemoBlueprint['candidates']['sample']>;

  return {
    language,
    organizationName: DEMO_ORG_NAME,
    jobs: {
      open: { ...t.openJob, stack: STACK },
      draft: { ...t.draftJob, stack: ['TypeScript', 'Next.js', 'NestJS'] },
    },
    challenge: {
      title: t.challengeTitle,
      businessContext: t.businessContext,
      stories: t.stories,
      contract: [
        {
          method: 'POST',
          path: '/tickets',
          summary: t.contractSummaries[0],
          storyKeys: ['HU-1'],
          requestExample: '{"title":"Login fails for SSO users","priority":"HIGH"}',
          responses: [
            { status: 201, description: 'Created' },
            { status: 400, description: 'Validation error' },
          ],
        },
        {
          method: 'GET',
          path: '/tickets',
          summary: t.contractSummaries[1],
          storyKeys: ['HU-2'],
          responses: [
            { status: 200, description: 'OK' },
            { status: 400, description: 'Invalid query' },
          ],
        },
        {
          method: 'POST',
          path: '/tickets/escalations',
          summary: t.contractSummaries[2],
          storyKeys: ['HU-3'],
          responses: [{ status: 200, description: '{"escalated": 3}' }],
        },
      ],
      hiddenTestNames: testRows.map((r) => ({
        storyKey: r.story,
        criterionKey: r.criterion,
        name: fullName(r),
      })),
    },
    candidates: {
      ...people,
      visitor: {
        name: t.visitorName,
        email: 'visitor@example.com',
        profile: profile(t, t.roles.sample, 3),
      },
    },
    behavioral: { segments: behavioralSegments, evaluation: behavioralEvaluation },
    grade: {
      tests,
      staticPart,
      review: { summary: t.review.summary, dimensions },
      comments,
      diff: demoDiff(),
      parts,
      score: overallGradeScore(parts) ?? 0,
    },
    defense: { questions, segments: defenseSegments, evaluation: defenseEvaluation },
  };
}
