import { z } from 'zod';
import { userStorySchema, type UserStory } from './challenge.js';
import {
  OWN_STORIES_FILE_MAX_BYTES,
  OWN_STORIES_MAX,
  OWN_STORY_CRITERIA_MAX,
  OWN_STORY_HTML,
  type OwnStoryInput,
} from './hiremind-config.js';

/**
 * Reto propio · nivel 1 (F4.6). Historias de la empresa en un markdown de su repo (`stories` en
 * hiremind.yml). HireMind las muestra TAL CUAL al candidato; la IA solo escribe los tests ocultos.
 *
 * Formato (estricto; todo lo anterior a la primera `## HU-` se ignora, p. ej. un título):
 *
 *   # Historias de usuario
 *
 *   ## HU-1: Listar los pedidos de un cliente
 *   Como cliente quiero ver mis pedidos para conocer su estado.
 *   Difficulty: EASY                       (opcional: EASY | MEDIUM | OPEN; alias "Dificultad:")
 *
 *   ### AC-1
 *   - Given: el cliente 42 tiene dos pedidos   (alias "Dado:" / "Dada:")
 *   - When: hace GET /customers/42/orders      (alias "Cuando:")
 *   - Then: recibe 200 con los dos pedidos     (alias "Entonces:")
 *
 * Reglas: de 1 a 5 historias numeradas en orden (HU-1, HU-2...), cada una con título (3-120),
 * descripción (10-600) y de 1 a 8 criterios AC-1, AC-2... en orden, cada uno con Given, When y
 * Then exactamente una vez (1-400 caracteres). Tope del archivo: OWN_STORIES_FILE_MAX_BYTES. Sin
 * etiquetas HTML ni caracteres de control. Cualquier otra línea dentro de un criterio es error.
 * El texto nunca se interpreta como HTML: se guarda como texto plano y se muestra escapado.
 */

export const ownStoryIssueSchema = z.object({
  /** Línea del markdown (1 = primera) o null si el problema es del archivo entero. */
  line: z.number().int().positive().nullable(),
  story: z
    .string()
    .regex(/^HU-[1-5]$/)
    .nullable(),
  message: z.string().min(1).max(300),
});
export type OwnStoryIssue = z.infer<typeof ownStoryIssueSchema>;

export type OwnStoriesParseResult =
  { ok: true; stories: UserStory[] } | { ok: false; issues: OwnStoryIssue[] };

const MAX_ISSUES = 20;
const STORY_HEADING = /^##\s+HU-(\d+)\s*:\s*(.*)$/;
const CRITERION_HEADING = /^###\s+AC-(\d+)\s*$/;
const ANY_HEADING = /^#{1,6}\s/;
const DIFFICULTY_LINE = /^(?:difficulty|dificultad)\s*:\s*(\S+)\s*$/i;
const STEP_LINE = /^[-*]\s+(given|dado|dada|when|cuando|then|entonces)\s*:\s*(.*)$/i;
// eslint-disable-next-line no-control-regex -- se buscan justamente caracteres de control
const CONTROL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

type Step = 'given' | 'when' | 'then';
const STEP_OF: Record<string, Step> = {
  given: 'given',
  dado: 'given',
  dada: 'given',
  when: 'when',
  cuando: 'when',
  then: 'then',
  entonces: 'then',
};

interface DraftCriterion {
  line: number;
  steps: Partial<Record<Step, string>>;
}

interface DraftStory {
  key: string;
  line: number;
  title: string;
  narrative: string[];
  difficulty: UserStory['difficulty'] | null;
  criteria: DraftCriterion[];
}

/** Parsea el markdown de historias con las reglas de arriba (nunca adivina). */
export function parseOwnStoriesMarkdown(raw: string): OwnStoriesParseResult {
  const issues: OwnStoryIssue[] = [];
  const fail = (line: number | null, story: string | null, message: string): void => {
    if (issues.length < MAX_ISSUES) issues.push({ line, story, message });
  };
  if (Buffer.byteLength(raw, 'utf8') > OWN_STORIES_FILE_MAX_BYTES) {
    fail(null, null, `The file is larger than ${String(OWN_STORIES_FILE_MAX_BYTES)} bytes`);
    return { ok: false, issues };
  }
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
  const stories: DraftStory[] = [];
  let story: DraftStory | null = null;
  let criterion: DraftCriterion | null = null;

  lines.forEach((text, index) => {
    const line = index + 1;
    const trimmed = text.trim();
    const key = story?.key ?? null;
    if (CONTROL_CHARS.test(text)) {
      fail(line, key, 'Control characters are not allowed');
      return;
    }
    if (OWN_STORY_HTML.test(text)) {
      fail(line, key, 'HTML tags are not allowed (write plain text)');
      return;
    }
    const storyMatch = STORY_HEADING.exec(trimmed);
    if (storyMatch) {
      const n = Number(storyMatch[1]);
      const expected = stories.length + 1;
      const storyKey = n >= 1 && n <= OWN_STORIES_MAX ? `HU-${String(n)}` : null;
      if (n !== expected) {
        fail(line, storyKey, `Expected "## HU-${String(expected)}: <title>" (stories go in order)`);
      }
      story = {
        key: `HU-${String(expected)}`,
        line,
        title: (storyMatch[2] ?? '').trim(),
        narrative: [],
        difficulty: null,
        criteria: [],
      };
      criterion = null;
      stories.push(story);
      return;
    }
    const criterionMatch = CRITERION_HEADING.exec(trimmed);
    if (criterionMatch) {
      if (story === null) {
        fail(line, null, 'A criterion "### AC-n" must be inside a story "## HU-n: <title>"');
        return;
      }
      const expected = story.criteria.length + 1;
      if (Number(criterionMatch[1]) !== expected) {
        fail(line, story.key, `Expected "### AC-${String(expected)}" (criteria go in order)`);
      }
      criterion = { line, steps: {} };
      story.criteria.push(criterion);
      return;
    }
    // Antes de la primera historia: preámbulo libre (título del documento, notas).
    if (story === null) return;
    if (ANY_HEADING.test(trimmed)) {
      fail(line, story.key, 'Only "## HU-n: <title>" and "### AC-n" headings are allowed');
      return;
    }
    if (criterion === null) {
      const difficulty = DIFFICULTY_LINE.exec(trimmed);
      if (difficulty) {
        const value = (difficulty[1] ?? '').toUpperCase();
        if (value === 'EASY' || value === 'MEDIUM' || value === 'OPEN') {
          if (story.difficulty !== null) fail(line, story.key, 'Difficulty is repeated');
          story.difficulty = value;
        } else {
          fail(line, story.key, 'Difficulty must be EASY, MEDIUM or OPEN');
        }
        return;
      }
      story.narrative.push(text.trimEnd());
      return;
    }
    if (trimmed === '') return;
    const step = STEP_LINE.exec(trimmed);
    if (!step) {
      fail(
        line,
        story.key,
        `Unexpected line in AC-${String(story.criteria.length)}: use "- Given: …", "- When: …" and "- Then: …"`,
      );
      return;
    }
    const name = STEP_OF[(step[1] ?? '').toLowerCase()] ?? 'given';
    if (criterion.steps[name] !== undefined) {
      fail(line, story.key, `"${name}" is repeated in AC-${String(story.criteria.length)}`);
      return;
    }
    criterion.steps[name] = (step[2] ?? '').trim();
  });

  if (stories.length === 0) {
    fail(null, null, 'No stories found: add at least one "## HU-1: <title>" section');
  }
  if (stories.length > OWN_STORIES_MAX) {
    fail(null, null, `At most ${String(OWN_STORIES_MAX)} stories are allowed`);
  }
  const out: UserStory[] = [];
  for (const draft of stories.slice(0, OWN_STORIES_MAX)) {
    const narrative = draft.narrative.join('\n').trim();
    if (draft.title.length < 3 || draft.title.length > 120) {
      fail(draft.line, draft.key, 'The title must have 3 to 120 characters');
    }
    if (narrative.length < 10 || narrative.length > 600) {
      fail(draft.line, draft.key, 'The description must have 10 to 600 characters');
    }
    if (draft.criteria.length === 0) {
      fail(draft.line, draft.key, 'Add at least one criterion "### AC-1"');
    }
    if (draft.criteria.length > OWN_STORY_CRITERIA_MAX) {
      fail(draft.line, draft.key, `At most ${String(OWN_STORY_CRITERIA_MAX)} criteria per story`);
    }
    draft.criteria.forEach((c, i) => {
      for (const step of ['given', 'when', 'then'] as const) {
        const value = c.steps[step];
        if (value === undefined || value.length === 0) {
          fail(c.line, draft.key, `AC-${String(i + 1)} needs "- ${capitalize(step)}: …"`);
        } else if (value.length > 400) {
          fail(c.line, draft.key, `AC-${String(i + 1)} "${step}" is longer than 400 characters`);
        }
      }
    });
    out.push({
      key: draft.key,
      title: draft.title,
      narrative,
      difficulty: draft.difficulty ?? 'MEDIUM',
      criteria: draft.criteria.map((c, i) => ({
        key: `AC-${String(i + 1)}`,
        given: c.steps.given ?? '',
        when: c.steps.when ?? '',
        then: c.steps.then ?? '',
      })),
    });
  }
  if (issues.length > 0) return { ok: false, issues };
  // Defensa en profundidad: lo que sale debe cumplir el esquema de HU que usa todo lo demás.
  const parsed = z.array(userStorySchema).safeParse(out);
  if (!parsed.success) {
    return { ok: false, issues: [{ line: null, story: null, message: 'Invalid stories' }] };
  }
  return { ok: true, stories: parsed.data };
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Historias en línea de hiremind.yml (ya validadas por el esquema) -> HUs del reto, tal cual. */
export function ownStoriesFromInput(inputs: readonly OwnStoryInput[]): UserStory[] {
  return inputs.map((s, i) =>
    userStorySchema.parse({
      key: `HU-${String(i + 1)}`,
      title: s.title.trim(),
      narrative: s.description.trim(),
      difficulty: s.difficulty ?? 'MEDIUM',
      criteria: s.criteria.map((c, j) => ({
        key: `AC-${String(j + 1)}`,
        given: c.given.trim(),
        when: c.when.trim(),
        then: c.then.trim(),
      })),
    }),
  );
}
