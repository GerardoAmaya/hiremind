import type { ContractEndpoint, Language, UserStory } from '@hiremind/shared';

export interface ChallengeMarkdownInput {
  language: Language;
  title: string;
  businessContext: string;
  stories: readonly UserStory[];
  contract: readonly ContractEndpoint[];
  deadlineAt: Date;
  durationMinutes: number;
  aiAllowed: boolean;
}

const TEXT = {
  es: {
    context: 'Contexto',
    stories: 'Historias de usuario',
    contract: 'Contrato de la API',
    method: 'Método',
    path: 'Ruta',
    summary: 'Descripción',
    statuses: 'Respuestas',
    storiesCol: 'HU',
    rules: 'Reglas',
    deadline: (date: string, minutes: number) =>
      `Tienes **${String(minutes)} minutos**. Hora límite: **${date} (UTC)**. Solo cuentan los pushes a la rama por defecto recibidos antes de esa hora; la fecha del commit no se toma en cuenta.`,
    ruleList: (ai: boolean) => [
      'Respeta el contrato: rutas, códigos HTTP y forma de las respuestas. El diseño interno es libre.',
      'La plantilla arranca con `GET /health` y escucha en `process.env.PORT`; mantenlos.',
      'Hay tests ocultos que se ejecutan contra tu último push a tiempo. No están en este repo.',
      'Al vencer el tiempo tu permiso pasa a solo lectura.',
      ai
        ? 'Puedes usar asistentes de IA; en la defensa te preguntaremos cómo los usaste.'
        : 'No está permitido usar asistentes de IA para este reto.',
    ],
    difficulty: { EASY: 'sencilla', MEDIUM: 'media', OPEN: 'abierta' },
    gherkin: { given: 'Dado', when: 'Cuando', then: 'Entonces' },
  },
  en: {
    context: 'Context',
    stories: 'User stories',
    contract: 'API contract',
    method: 'Method',
    path: 'Path',
    summary: 'Description',
    statuses: 'Responses',
    storiesCol: 'Story',
    rules: 'Rules',
    deadline: (date: string, minutes: number) =>
      `You have **${String(minutes)} minutes**. Deadline: **${date} (UTC)**. Only pushes to the default branch received before that time count; commit dates are ignored.`,
    ruleList: (ai: boolean) => [
      'Follow the contract: paths, HTTP status codes and response shapes. Internal design is up to you.',
      'The template starts with `GET /health` and listens on `process.env.PORT`; keep both.',
      'Hidden tests run against your last on-time push. They are not in this repo.',
      'When time is up your access becomes read-only.',
      ai
        ? 'AI assistants are allowed; in the defense round we will ask how you used them.'
        : 'AI assistants are not allowed for this challenge.',
    ],
    difficulty: { EASY: 'easy', MEDIUM: 'medium', OPEN: 'open' },
    gherkin: { given: 'Given', when: 'When', then: 'Then' },
  },
} as const;

/** Texto de una celda de tabla Markdown: una línea, sin `|` que rompa la tabla. */
function cell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

/** Texto en línea: sin saltos que permitan inventar secciones. */
function line(value: string): string {
  return value.replace(/\r?\n+/g, ' ').trim();
}

/** CHALLENGE.md del repo del candidato, en el idioma de la vacante. */
export function renderChallengeMarkdown(input: ChallengeMarkdownInput): string {
  const t = TEXT[input.language];
  const deadline = input.deadlineAt.toISOString().replace('T', ' ').slice(0, 16);
  const out: string[] = [
    `# ${line(input.title)}`,
    '',
    `## ${t.context}`,
    '',
    input.businessContext.trim(),
    '',
  ];

  out.push(`## ${t.stories}`, '');
  for (const story of input.stories) {
    out.push(`### ${story.key} · ${line(story.title)} (${t.difficulty[story.difficulty]})`, '');
    out.push(line(story.narrative), '');
    out.push('```gherkin');
    for (const criterion of story.criteria) {
      out.push(`# ${criterion.key}`);
      out.push(`${t.gherkin.given} ${line(criterion.given)}`);
      out.push(`${t.gherkin.when} ${line(criterion.when)}`);
      out.push(`${t.gherkin.then} ${line(criterion.then)}`);
    }
    out.push('```', '');
  }

  out.push(`## ${t.contract}`, '');
  out.push(`| ${t.method} | ${t.path} | ${t.summary} | ${t.statuses} | ${t.storiesCol} |`);
  out.push('| --- | --- | --- | --- | --- |');
  for (const endpoint of input.contract) {
    const statuses = endpoint.responses
      .map((r) => `${String(r.status)} ${cell(r.description)}`)
      .join('<br>');
    out.push(
      `| ${endpoint.method} | \`${cell(endpoint.path)}\` | ${cell(endpoint.summary)} | ${statuses} | ${endpoint.storyKeys.join(', ')} |`,
    );
  }
  out.push('');

  out.push(`## ${t.rules}`, '', t.deadline(deadline, input.durationMinutes), '');
  for (const rule of t.ruleList(input.aiAllowed)) out.push(`- ${rule}`);
  out.push('');
  return out.join('\n');
}
