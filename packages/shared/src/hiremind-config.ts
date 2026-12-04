import { z } from 'zod';

/**
 * F4.6 · Repo base propio. `hiremind.yml` en la raíz del repo de la empresa declara cómo instalar,
 * arrancar y comprobar la app. Esquema en lista blanca (strict): un campo desconocido es error.
 *
 * Los comandos se ejecutan SIEMPRE dentro del sandbox del runner (contenedor sin secretos, con
 * topes de tiempo y memoria). Aun así se validan: una sola línea, sin NUL y con largo acotado,
 * para que nunca se interpolen saltos de línea en un script.
 *
 * Ejemplo:
 *   version: 1
 *   runtime: node22
 *   install: npm ci
 *   start: npm start
 *   port: 3000
 *   health: /health
 *   workdir: services/api   # opcional
 *   stories: docs/historias.md  # opcional: "reto propio" nivel 1 (HUs de la empresa, tests de IA)
 *
 * `stories` (nivel 1) es una ruta a un markdown del repo (formato en own-stories.ts) o una lista
 * en línea de 1 a 5 historias. HireMind las usa TAL CUAL: la IA solo escribe los tests ocultos.
 */

/** Nombre fijo del archivo en la raíz del repo. */
export const HIREMIND_CONFIG_FILE = 'hiremind.yml';
/** Tope del archivo de configuración (se rechaza antes de parsear el YAML). */
// 16 KiB: caben 5 historias en línea con sus criterios.
export const HIREMIND_CONFIG_MAX_BYTES = 16 * 1024;

/** Runtimes iniciales (imágenes del runner). El resto, bajo demanda. */
export const ORG_REPO_RUNTIMES = ['node22', 'python3.12', 'java21'] as const;
export const orgRepoRuntimeSchema = z.enum(ORG_REPO_RUNTIMES);
export type OrgRepoRuntime = z.infer<typeof orgRepoRuntimeSchema>;

// ---------------------------------------------------------------------------------------------
// Topes del repo base (validación al elegirlo, descarga del snapshot y runner)
// ---------------------------------------------------------------------------------------------

/** Tamaño máximo del snapshot (tarball comprimido y suma de blobs del árbol). */
export const ORG_REPO_MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
/** Tope de bytes descomprimidos al extraer el tarball (anti bomba de compresión). */
export const ORG_REPO_MAX_EXTRACTED_BYTES = 100 * 1024 * 1024;
/** Número máximo de archivos del repo. */
export const ORG_REPO_MAX_FILES = 3000;
/** Tope de un archivo para entrar al contexto de la IA (los mayores se omiten). */
export const ORG_REPO_AI_FILE_MAX_BYTES = 12 * 1024;
/** Presupuesto total del contexto del repo que recibe la IA (árbol + archivos). */
export const ORG_REPO_AI_CONTEXT_MAX_BYTES = 60 * 1024;
/** Tope de `install` en el runner (segundos). */
export const ORG_REPO_INSTALL_TIMEOUT_SECONDS = 300;
/** Tope de `start` hasta que `health` responde (segundos). */
export const ORG_REPO_START_TIMEOUT_SECONDS = 60;
/** Archivos que puede escribir la solución de referencia sobre el snapshot. */
export const ORG_REPO_REFERENCE_MAX_FILES = 40;

/** Comando de una sola línea: sin saltos de línea ni NUL, largo acotado. */
const commandSchema = z
  .string()
  .max(500)
  .regex(/^[^\r\n\0]+$/, 'must be a single line without control characters')
  .refine((value) => value.trim().length > 0, 'must not be blank');

/** Ruta HTTP del health check: relativa al host, sin esquema, sin `..` ni `//` inicial. */
export const healthPathSchema = z
  .string()
  .max(200)
  .regex(
    /^\/(?!\/)(?!.*\.\.)[A-Za-z0-9._~\-/]*(?:\?[A-Za-z0-9._~\-=&]*)?$/,
    'must be an absolute path like /health',
  );

/** Directorio de trabajo relativo a la raíz del repo, sin `..` ni `/` inicial. */
export const workdirSchema = z
  .string()
  .max(200)
  .regex(
    /^(?!\/)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/,
    'must be a relative path inside the repository',
  );

// ---------------------------------------------------------------------------------------------
// Reto propio · nivel 1: historias de la empresa (en línea o en un markdown del repo)
// ---------------------------------------------------------------------------------------------

/** Historias propias: de 1 a 5 (HU-1..HU-5, en orden). */
export const OWN_STORIES_MIN = 1;
export const OWN_STORIES_MAX = 5;
/** Criterios por historia (mismo tope que las HUs generadas). */
export const OWN_STORY_CRITERIA_MAX = 8;
/** Tope del markdown de historias (se rechaza antes de parsear). */
export const OWN_STORIES_FILE_MAX_BYTES = 32 * 1024;

/**
 * Texto de una historia: sin caracteres de control (salvo saltos de línea y tabuladores) y sin
 * etiquetas HTML. Nunca se interpreta como HTML; se rechaza para que se vea igual en todas partes.
 */
// eslint-disable-next-line no-control-regex -- se buscan justamente caracteres de control
const CONTROL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
export const OWN_STORY_HTML = /<\/?[A-Za-z!?][^>]*>/;
function ownText(min: number, max: number) {
  return z
    .string()
    .max(max)
    .refine((v) => v.trim().length >= min, `must have at least ${String(min)} characters`)
    .refine((v) => !CONTROL_CHARS.test(v), 'must not contain control characters')
    .refine((v) => !OWN_STORY_HTML.test(v), 'must not contain HTML tags');
}

/** Criterio Gherkin de una historia propia (las claves AC-n salen del orden). */
export const ownCriterionSchema = z
  .object({ given: ownText(1, 400), when: ownText(1, 400), then: ownText(1, 400) })
  .strict();

/** Historia propia en línea dentro de hiremind.yml. */
export const ownStoryInputSchema = z
  .object({
    id: z.string().regex(/^HU-[1-5]$/, 'must be HU-1 to HU-5'),
    title: ownText(3, 120),
    description: ownText(10, 600),
    difficulty: z.enum(['EASY', 'MEDIUM', 'OPEN']).optional(),
    criteria: z.array(ownCriterionSchema).min(1).max(OWN_STORY_CRITERIA_MAX),
  })
  .strict();
export type OwnStoryInput = z.infer<typeof ownStoryInputSchema>;

/** Ruta del markdown de historias: relativa, dentro del repo, terminada en `.md`. */
export const storiesPathSchema = z
  .string()
  .max(200)
  .regex(
    /^(?!\/)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.md$/i,
    'must be a relative path to a .md file inside the repository',
  );

export const ownStoriesSchema = z.union([
  storiesPathSchema,
  z
    .array(ownStoryInputSchema)
    .min(OWN_STORIES_MIN)
    .max(OWN_STORIES_MAX)
    .superRefine((stories, ctx) => {
      stories.forEach((story, i) => {
        if (story.id !== `HU-${String(i + 1)}`) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'id'],
            message: `must be HU-${String(i + 1)} (stories are numbered in order)`,
          });
        }
      });
    }),
]);

// ---------------------------------------------------------------------------------------------
// Reto propio · nivel 2: tests ocultos de la empresa (`hidden_tests` + `test`)
// ---------------------------------------------------------------------------------------------

/**
 * Carpeta de tests ocultos: mismas reglas que `workdir` y además sin segmentos `.` (nunca la raíz)
 * ni `.git`/`.github`. HireMind la QUITA del snapshot que recibe el candidato y la restaura solo
 * dentro del sandbox al calificar.
 */
export const hiddenTestsDirSchema = workdirSchema
  .refine((p) => p.split('/').every((s) => s !== '.'), 'must not be the repository root')
  .refine((p) => !/^\.git(?:hub)?(?:\/|$)/i.test(p), 'must not be inside .git or .github');

/**
 * Reporte de los tests propios: el comando `test` escribe JUnit XML (uno o varios `*.xml`) en la
 * carpeta `$HIREMIND_REPORT_DIR`. Topes del reporte y del paso de tests.
 */
export const OWN_TESTS_REPORT_ENV = 'HIREMIND_REPORT_DIR';
export const OWN_TESTS_REPORT_MAX_FILES = 50;
export const OWN_TESTS_REPORT_MAX_BYTES = 4 * 1024 * 1024;
export const OWN_TESTS_TIMEOUT_SECONDS = 240;

/** ¿`path` está dentro de `dir` (o es `dir`)? Sin distinguir mayúsculas: quitar de más es seguro. */
export function isInsideRepoDir(path: string, dir: string): boolean {
  const p = path.toLowerCase();
  const d = dir.toLowerCase().replace(/\/+$/, '');
  return p === d || p.startsWith(`${d}/`);
}

export const hiremindConfigSchema = z
  .object({
    version: z.literal(1),
    runtime: orgRepoRuntimeSchema,
    install: commandSchema,
    start: commandSchema,
    port: z.number().int().min(1024).max(65535),
    health: healthPathSchema,
    workdir: workdirSchema.optional(),
    stories: ownStoriesSchema.optional(),
    hidden_tests: hiddenTestsDirSchema.optional(),
    test: commandSchema.optional(),
  })
  .strict()
  .superRefine((config, ctx) => {
    const hasDir = config.hidden_tests !== undefined;
    const hasCommand = config.test !== undefined;
    if (hasDir !== hasCommand) {
      ctx.addIssue({
        code: 'custom',
        path: [hasDir ? 'test' : 'hidden_tests'],
        message: 'hidden_tests and test go together (own hidden tests, level 2)',
      });
    }
    if (!hasDir || config.hidden_tests === undefined) return;
    if (config.stories === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['stories'],
        message: 'own hidden tests need your own stories (add stories)',
      });
    }
    const dir = config.hidden_tests;
    if (config.workdir !== undefined && isInsideRepoDir(config.workdir, dir)) {
      ctx.addIssue({
        code: 'custom',
        path: ['workdir'],
        message: 'workdir must not be inside hidden_tests (it is removed from the candidate repo)',
      });
    }
    if (typeof config.stories === 'string' && isInsideRepoDir(config.stories, dir)) {
      ctx.addIssue({
        code: 'custom',
        path: ['stories'],
        message: 'the stories file must not be inside hidden_tests',
      });
    }
    if (isInsideRepoDir(HIREMIND_CONFIG_FILE, dir)) {
      ctx.addIssue({ code: 'custom', path: ['hidden_tests'], message: 'invalid directory' });
    }
  });
export type HiremindConfig = z.infer<typeof hiremindConfigSchema>;

/**
 * Modo del reto sobre el repo propio, detectado de hiremind.yml:
 * - `ai`: la IA escribe HUs, tests y referencia (F4.6 original);
 * - `own_stories` (nivel 1): HUs de la empresa tal cual; la IA solo escribe los tests;
 * - `own_tests` (nivel 2): HUs y tests ocultos de la empresa; sin IA en la generación.
 */
export const ownChallengeLevelSchema = z.enum(['ai', 'own_stories', 'own_tests']);
export type OwnChallengeLevel = z.infer<typeof ownChallengeLevelSchema>;

export function ownChallengeLevel(
  config: Pick<HiremindConfig, 'stories' | 'hidden_tests'>,
): OwnChallengeLevel {
  if (config.hidden_tests !== undefined) return 'own_tests';
  return config.stories === undefined ? 'ai' : 'own_stories';
}

/**
 * Convención para atribuir cada test propio a su HU y criterio: el nombre del test (o su clase)
 * lleva la etiqueta `HU-n` seguida de `AC-m`, con `-`, `_`, espacio o nada como separador y sin
 * distinguir mayúsculas. Ejemplos válidos: `[HU-1][AC-2] repone stock`, `test_hu1_ac2_restock`,
 * `HU_1_AC_2_restocks` o la clase `Hu1Ac2Test`. La etiqueta no puede ir pegada a otras letras o
 * números por delante (`TestHU1AC2` no cuenta). Un test sin etiqueta corre, pero no puntúa.
 */
export const OWN_TEST_TAG =
  /(?<![A-Za-z0-9])HU[-_ ]?([1-5])(?![0-9])[^A-Za-z0-9]{0,3}AC[-_ ]?(\d{1,2})(?![0-9])/i;

export function ownTestTag(text: string): { storyKey: string; criterionKey: string } | null {
  const match = OWN_TEST_TAG.exec(text);
  if (match === null) return null;
  return { storyKey: `HU-${match[1] ?? ''}`, criterionKey: `AC-${String(Number(match[2]))}` };
}

/** Repo `owner/name` de GitHub (mismas reglas que GitHub). */
export const githubRepoFullNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/);

/** SHA de commit completo (40 hex, minúsculas). */
export const commitShaSchema = z.string().regex(/^[0-9a-f]{40}$/);

/** Id de instalación de la GitHub App (numérico, cabe en un entero seguro de JS). */
export const githubInstallationIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
