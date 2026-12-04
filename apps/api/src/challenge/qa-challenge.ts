import {
  QA_MAX_BUGS,
  type GeneratedFile,
  type GeneratedQaChallenge,
  type RunnerResult,
  type RunnerVariant,
  type SeededBug,
} from '@hiremind/shared';
import { z } from 'zod';
import type { RunEvaluation } from './challenge-runs.js';
import {
  checkHiddenTests,
  checkReferenceFiles,
  checkSizes,
  checkSpec,
  TEMPLATE_RULES,
  type HiddenTestName,
} from './challenge-validation.js';

/**
 * Retos QA (F4.5, plantilla QA, tipo CODE): app de referencia correcta + fallas sembradas como
 * reemplazos exactos + tests de referencia ocultos. La plantilla QA del runner tiene la misma
 * estructura que la plantilla API, así que sus reglas (rutas bajo src/, vitest con fetch a
 * CHALLENGE_BASE_URL y nombres [HU-n][AC-m]) son las mismas.
 */
const QA_RULES = TEMPLATE_RULES.API;

/** Variante del runner con todas las fallas a la vez (la app que recibe el candidato). */
export const ALL_BUGS = 'ALL_BUGS';

/** Reemplazo ubicado en el contenido original de su archivo. */
interface LocatedReplacement {
  bug: string;
  path: string;
  start: number;
  end: number;
  replace: string;
}

/** Todas las apariciones de `needle` en `haystack` (hasta 2: solo importa si es única). */
function occurrences(haystack: string, needle: string): number[] {
  const found: number[] = [];
  let from = 0;
  while (found.length < 2) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) break;
    found.push(index);
    from = index + 1;
  }
  return found;
}

/**
 * Ubica cada reemplazo en el archivo ORIGINAL. Errores: archivo inexistente, `find` ausente o
 * repetido, reemplazo sin efecto y reemplazos que se solapan (de la misma falla o de otras).
 */
function locate(
  files: readonly GeneratedFile[],
  bugs: readonly Pick<SeededBug, 'key' | 'replacements'>[],
  errors: string[],
): LocatedReplacement[] {
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const located: LocatedReplacement[] = [];
  for (const bug of bugs) {
    for (const replacement of bug.replacements) {
      const content = byPath.get(replacement.path);
      if (content === undefined) {
        errors.push(`${bug.key}: ${replacement.path} is not a reference file`);
        continue;
      }
      if (replacement.find === replacement.replace) {
        errors.push(`${bug.key}: a replacement in ${replacement.path} changes nothing`);
        continue;
      }
      const found = occurrences(content, replacement.find);
      if (found.length !== 1) {
        errors.push(
          `${bug.key}: "find" must appear exactly once in ${replacement.path} (found ${
            found.length === 0 ? 'none' : 'more than one'
          })`,
        );
        continue;
      }
      const start = found[0] ?? 0;
      located.push({
        bug: bug.key,
        path: replacement.path,
        start,
        end: start + replacement.find.length,
        replace: replacement.replace,
      });
    }
  }
  // Solapamientos por archivo (rangos semiabiertos [start, end)).
  const byFile = new Map<string, LocatedReplacement[]>();
  for (const item of located) byFile.set(item.path, [...(byFile.get(item.path) ?? []), item]);
  for (const [path, items] of byFile) {
    const sorted = [...items].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1];
      const current = sorted[i];
      if (previous !== undefined && current !== undefined && current.start < previous.end) {
        errors.push(
          previous.bug === current.bug
            ? `${current.bug}: two replacements overlap in ${path}`
            : `${previous.bug} and ${current.bug} replace overlapping text in ${path}`,
        );
      }
    }
  }
  return located;
}

/**
 * Aplica los reemplazos de las fallas dadas sobre la referencia (todas contra el contenido
 * original, de atrás hacia adelante). Lanza si algún reemplazo no es aplicable: la validación
 * semántica ya debió rechazarlo.
 */
export function applyBugs(
  files: readonly GeneratedFile[],
  bugs: readonly Pick<SeededBug, 'key' | 'replacements'>[],
): GeneratedFile[] {
  const errors: string[] = [];
  const located = locate(files, bugs, errors);
  if (errors.length > 0) throw new Error(`Bug replacements are not applicable: ${errors[0] ?? ''}`);
  return files.map((file) => {
    const edits = located.filter((l) => l.path === file.path).sort((a, b) => b.start - a.start);
    let content = file.content;
    for (const edit of edits) {
      content = content.slice(0, edit.start) + edit.replace + content.slice(edit.end);
    }
    return { path: file.path, content };
  });
}

/**
 * El runner rechaza solicitudes serializadas de más de 16 KiB; dejamos margen y rechazamos (y
 * regeneramos) retos cuya solicitud VALIDATE_QA estimada pase de 14 KiB.
 */
export const QA_REQUEST_MAX_BYTES = 14 * 1024;

/** Longitudes holgadas de las URLs firmadas y del callback para estimar el tamaño. */
const URL_ALLOWANCE = { signed: 1024, callback: 256 } as const;

/** Tamaño estimado en bytes de la solicitud VALIDATE_QA serializada (URLs con longitud holgada). */
export function estimateQaRequestBytes(bugs: readonly SeededBug[]): number {
  const uuid = '00000000-0000-7000-8000-000000000000';
  const request = {
    runId: uuid,
    challengeId: uuid,
    purpose: 'VALIDATE_QA',
    template: 'QA',
    workspace: { kind: 'bundle', url: 'u'.repeat(URL_ALLOWANCE.signed) },
    hiddenTestsUrl: 'u'.repeat(URL_ALLOWANCE.signed),
    callbackUrl: 'u'.repeat(URL_ALLOWANCE.callback),
    variants: qaVariants(bugs),
  };
  return Buffer.byteLength(JSON.stringify(request), 'utf8');
}

/** Variantes para VALIDATE_QA: cada falla sola y luego todas juntas. */
export function qaVariants(bugs: readonly SeededBug[]): RunnerVariant[] {
  return [
    ...bugs.map((bug) => ({ key: bug.key, replacements: bug.replacements })),
    { key: ALL_BUGS, replacements: bugs.flatMap((bug) => bug.replacements) },
  ];
}

/**
 * Verificaciones semánticas de un reto QA, después de Zod. Devuelve los errores (vacío si es
 * válido); el texto vuelve a la IA como contexto para regenerar.
 */
export function validateGeneratedQaChallenge(qa: GeneratedQaChallenge): string[] {
  const errors: string[] = [];
  // Especificación: en QA las HUs describen la app, la dificultad escalonada no aplica.
  const criteria = checkSpec(qa, errors, { difficulty: false });
  checkHiddenTests(qa.referenceTests, QA_RULES, criteria, errors, 'reference test');
  checkReferenceFiles(qa.referenceApp, QA_RULES, errors);

  // Fallas: BUG-1..BUG-n en orden, cada una sobre un criterio existente.
  qa.bugs.forEach((bug, index) => {
    const expected = `BUG-${String(index + 1)}`;
    if (bug.key !== expected) errors.push(`bug ${String(index + 1)} must have key ${expected}`);
    if (criteria.get(bug.storyKey)?.has(bug.criterionKey) !== true) {
      errors.push(`${bug.key} points to missing ${bug.storyKey}/${bug.criterionKey}`);
    }
  });
  if (qa.bugs.length > QA_MAX_BUGS) errors.push('too many bugs');
  locate(qa.referenceApp, qa.bugs, errors);
  const requestBytes = estimateQaRequestBytes(qa.bugs);
  if (requestBytes > QA_REQUEST_MAX_BYTES) {
    errors.push(
      `the bug replacements are too large for the runner (${String(requestBytes)} bytes, max ${String(QA_REQUEST_MAX_BYTES)}): keep each find/replace to one or two lines`,
    );
  }

  const groups: [string, GeneratedFile[]][] = [
    ['reference tests', qa.referenceTests],
    ['reference app', qa.referenceApp],
  ];
  if (errors.length === 0) groups.push(['app with all bugs', applyBugs(qa.referenceApp, qa.bugs)]);
  checkSizes(groups, errors);
  return errors;
}

/** Vista de una falla para el reclutador (sin reemplazos) y su detección en la validación. */
export const qaBugViewSchema = z.object({
  key: z.string(),
  title: z.string(),
  description: z.string(),
  storyKey: z.string(),
  criterionKey: z.string(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  detectedByReference: z.boolean().nullable(),
});
export type QaBugView = z.infer<typeof qaBugViewSchema>;
export const qaBugViewsSchema = z.array(qaBugViewSchema);

export function qaBugViews(bugs: readonly SeededBug[]): QaBugView[] {
  return bugs.map((bug) => ({
    key: bug.key,
    title: bug.title,
    description: bug.description,
    storyKey: bug.storyKey,
    criterionKey: bug.criterionKey,
    severity: bug.severity,
    detectedByReference: null,
  }));
}

export interface QaRunEvaluation extends RunEvaluation {
  /** BUG-n -> ¿algún test falló con esa falla aplicada sola? */
  detection: Record<string, boolean>;
}

/**
 * ¿La corrida VALIDATE_QA cumplió lo esperado?
 * - La referencia corrió todos los tests de referencia y todos pasaron.
 * - Cada BUG-n, aplicada sola, hizo fallar al menos un test (si no, la falla no es detectable).
 * - ALL_BUGS arrancó (su resultado no es start_failed): es la app que recibe el candidato.
 */
export function evaluateQaRun(
  result: RunnerResult,
  expected: readonly HiddenTestName[],
  bugKeys: readonly string[],
): QaRunEvaluation {
  const passed = result.tests.filter((t) => t.status === 'passed').length;
  const failed = result.tests.length - passed;
  const problems: string[] = [];
  if (result.outcome === 'error') {
    problems.push(`reference app: runner error ${result.errorCode ?? 'internal'}`);
  }
  const ran = new Set(result.tests.map((t) => t.name));
  for (const test of expected.filter((e) => !ran.has(e.name)).slice(0, 20)) {
    problems.push(`reference test did not run: ${test.name}`);
  }
  for (const test of result.tests) {
    if (test.status !== 'passed') {
      problems.push(`reference app fails "${test.name}"${test.message ? `: ${test.message}` : ''}`);
    }
  }

  const variants = new Map((result.variants ?? []).map((v) => [v.key, v]));
  const detection: Record<string, boolean> = {};
  for (const key of bugKeys) {
    const variant = variants.get(key);
    const detected = variant?.tests.some((t) => t.status === 'failed') === true;
    detection[key] = detected;
    if (variant === undefined) problems.push(`${key}: the runner did not report this variant`);
    else if (variant.outcome === 'error') {
      problems.push(
        `${key}: the app with only this bug did not run (${variant.errorCode ?? 'internal'}); bugs must not crash the app`,
      );
    } else if (!detected) {
      problems.push(`${key}: no reference test fails with this bug applied (it is not detectable)`);
    }
  }
  const all = variants.get(ALL_BUGS);
  if (all === undefined) problems.push('ALL_BUGS: the runner did not report this variant');
  else if (all.outcome === 'error' && all.errorCode === 'start_failed') {
    problems.push('ALL_BUGS: the app with every bug applied does not start');
  }
  return { passed, failed, ok: problems.length === 0, problems, detection };
}
