import type { ContractEndpoint, Language, UserStory } from '@hiremind/shared';

export interface ChallengeMarkdownInput {
  language: Language;
  title: string;
  businessContext: string;
  stories: readonly UserStory[];
  contract: readonly ContractEndpoint[];
  /** null = repo de la vacante (plantilla): el reloj de cada candidato arranca al iniciar su reto. */
  deadlineAt: Date | null;
  durationMinutes: number;
  aiAllowed: boolean;
  /**
   * Rama de entrega (repos nuevos): el README dice el nombre exacto y que `main` no cuenta. null =
   * repo anterior, sin sección de entrega por rama.
   */
  deliveryBranch?: string | null;
  /** F4.5: `qa` = la app trae fallas sembradas y el candidato las caza con tests. */
  kind?: 'code' | 'qa';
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
    deliveryTitle: 'Cómo entregar',
    deliveryRules: (branch: string) => [
      `La rama \`${branch}\` ya existe en este repo, apuntando al commit inicial: haz checkout, commitea y haz push SOLO a ella (si no la ves, créala con ese nombre desde \`main\`: cuenta igual). Los pushes a \`main\` no cuentan como entrega y se ignoran.`,
      `Al terminar abre un Pull Request de \`${branch}\` hacia \`main\`. Se califica el último commit de \`${branch}\` recibido antes de la hora límite.`,
    ],
    deadlineBranch: (date: string, minutes: number, branch: string) =>
      `Tienes **${String(minutes)} minutos**. Hora límite: **${date} (UTC)**. Solo cuentan los pushes a la rama \`${branch}\` recibidos antes de esa hora; la fecha del commit no se toma en cuenta.`,
    noDeadline: (minutes: number) =>
      `Tendrás **${String(minutes)} minutos** desde que inicies el reto. La hora límite se fija entonces; solo cuentan los pushes a la rama por defecto recibidos antes de ella.`,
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
    qaStories: 'Especificación (cómo DEBE comportarse la API)',
    qaTask: 'Tu tarea',
    qaTaskText: [
      'La API de este repo implementa la especificación de arriba, pero tiene fallas sembradas: hay comportamientos que no cumplen las historias o el contrato.',
      '1. Escribe tests automatizados con vitest en la carpeta `tests/` que detecten cada falla que encuentres (un test que falla contra esta app y que pasaría contra una app correcta). Mira el README para correrlos.',
      '2. Lista las fallas en `BUGS.md`: para cada una, la HU y el criterio que incumple, los pasos para reproducirla, el resultado esperado y el obtenido, y el test que la detecta.',
      'No necesitas corregir el código de `src/`: se evalúan tus tests y tu `BUGS.md`.',
    ],
    qaRuleList: (ai: boolean) => [
      'Tus tests deben pasar contra una versión correcta de la app: un test que falla sin que haya una falla real cuenta como falso positivo.',
      'La app arranca con `GET /health` y escucha en `process.env.PORT`.',
      'Al vencer el tiempo tu permiso pasa a solo lectura.',
      ai
        ? 'Puedes usar asistentes de IA; en la defensa te preguntaremos cómo los usaste.'
        : 'No está permitido usar asistentes de IA para este reto.',
    ],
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
    deliveryTitle: 'How to deliver',
    deliveryRules: (branch: string) => [
      `The \`${branch}\` branch already exists in this repo, pointing at the initial commit: check it out, commit and push ONLY to it (if you don’t see it, create it with that name from \`main\`: it counts the same). Pushes to \`main\` do not count as a delivery and are ignored.`,
      `When you finish, open a Pull Request from \`${branch}\` into \`main\`. The last commit on \`${branch}\` received before the deadline is graded.`,
    ],
    deadlineBranch: (date: string, minutes: number, branch: string) =>
      `You have **${String(minutes)} minutes**. Deadline: **${date} (UTC)**. Only pushes to the \`${branch}\` branch received before that time count; commit dates are ignored.`,
    noDeadline: (minutes: number) =>
      `You will have **${String(minutes)} minutes** from the moment you start the challenge. The deadline is set then; only pushes to the default branch received before it count.`,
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
    qaStories: 'Specification (how the API MUST behave)',
    qaTask: 'Your task',
    qaTaskText: [
      'The API in this repo implements the specification above, but it has seeded bugs: some behaviors do not follow the stories or the contract.',
      '1. Write automated tests with vitest in the `tests/` folder that detect every bug you find (a test that fails against this app and would pass against a correct one). See the README to run them.',
      '2. List the bugs in `BUGS.md`: for each one, the story and criterion it breaks, the steps to reproduce it, the expected and actual result, and the test that detects it.',
      'You do not need to fix the code in `src/`: your tests and your `BUGS.md` are what we evaluate.',
    ],
    qaRuleList: (ai: boolean) => [
      'Your tests must pass against a correct version of the app: a test that fails without a real bug counts as a false positive.',
      'The app answers `GET /health` and listens on `process.env.PORT`.',
      'When time is up your access becomes read-only.',
      ai
        ? 'AI assistants are allowed; in the defense round we will ask how you used them.'
        : 'AI assistants are not allowed for this challenge.',
    ],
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
  const deadline = input.deadlineAt?.toISOString().replace('T', ' ').slice(0, 16) ?? null;
  const out: string[] = [
    `# ${line(input.title)}`,
    '',
    `## ${t.context}`,
    '',
    input.businessContext.trim(),
    '',
  ];

  const qa = input.kind === 'qa';
  const branch = input.deliveryBranch ?? null;
  out.push(`## ${qa ? t.qaStories : t.stories}`, '');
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

  if (qa) {
    out.push(`## ${t.qaTask}`, '');
    for (const paragraph of t.qaTaskText) out.push(paragraph, '');
  }
  out.push(
    `## ${t.rules}`,
    '',
    deadline === null
      ? t.noDeadline(input.durationMinutes)
      : branch === null
        ? t.deadline(deadline, input.durationMinutes)
        : t.deadlineBranch(deadline, input.durationMinutes, branch),
    '',
  );
  if (branch !== null) {
    out.push(`## ${t.deliveryTitle}`, '');
    for (const rule of t.deliveryRules(branch)) out.push(`- ${rule}`);
    out.push('');
  }
  for (const rule of (qa ? t.qaRuleList : t.ruleList)(input.aiAllowed)) out.push(`- ${rule}`);
  out.push('');
  return out.join('\n');
}
