import {
  challengeTemplateSourceSchema,
  type ChallengeFailureDetail,
  type RunnerResult,
  type UserStory,
} from '@hiremind/shared';
import type { RunEvaluation } from '../challenge-runs.js';
import type { HiddenTestName } from '../challenge-validation.js';

/**
 * Reto propio · nivel 2 (F4.6): HUs y tests ocultos de la empresa (`hidden_tests` + `test` en
 * hiremind.yml). No hay IA: la generación pide UNA corrida VALIDATE_TEMPLATE sobre el snapshot del
 * commit fijado, que restaura los tests en el sandbox, corre `test` y lee el reporte JUnit.
 *
 * No se espera que la base pase ni que falle (es el código de la empresa tal cual): solo que el
 * comando corra, produzca un reporte legible y que cada HU y cada criterio tengan al menos un test
 * etiquetado (`HU-n AC-m` en el nombre o la clase del test). Los nombres etiquetados quedan como
 * `hiddenTestNames` y la calificación los cruza igual que los tests de la IA.
 */

/** ¿El reto es de nivel 2? (origen org_repo con `hidden_tests` en la config fijada). */
export function isOwnTestsSource(templateSource: unknown): boolean {
  const parsed = challengeTemplateSourceSchema.safeParse(templateSource);
  return (
    parsed.success &&
    parsed.data.kind === 'org_repo' &&
    parsed.data.config.hidden_tests !== undefined
  );
}

/** Versión del "generador" del nivel 2 (sin IA) que queda en Challenge.promptVersion. */
export const OWN_TESTS_PROMPT_REF = 'company-tests@1';

const ERROR_HINTS: Readonly<Record<NonNullable<RunnerResult['errorCode']>, string>> = {
  install_failed: 'The install command failed in the sandbox: check `install` in hiremind.yml.',
  start_failed:
    'The app did not start or did not answer the health check: check `start`, `port` and `health`.',
  timeout: 'The run exceeded the time limit: make the tests faster.',
  tests_unreadable:
    'The test command did not write a JUnit XML report to $HIREMIND_REPORT_DIR (or the report could not be read).',
  internal:
    'The sandbox could not prepare the run (for example, the hidden_tests directory is missing at the pinned commit).',
};

export interface OwnTestsEvaluation extends RunEvaluation {
  /** Tests etiquetados que la calificación espera (vacío si no es ok). */
  names: HiddenTestName[];
  /** Qué corregir, por HU cuando aplica (vacío si ok). */
  issues: ChallengeFailureDetail[];
}

export function evaluateOwnTestsRun(
  result: RunnerResult,
  stories: readonly UserStory[],
): OwnTestsEvaluation {
  const passed = result.tests.filter((t) => t.status === 'passed').length;
  const failed = result.tests.length - passed;
  const issues: ChallengeFailureDetail[] = [];
  const fail = (storyKey: string | null, message: string): void => {
    if (issues.length < 20) issues.push({ storyKey, message: message.slice(0, 500) });
  };

  if (result.outcome === 'error') {
    fail(null, ERROR_HINTS[result.errorCode ?? 'internal']);
  } else {
    const tagged = result.tests.filter(
      (t): t is typeof t & { storyKey: string; criterionKey: string } =>
        t.storyKey !== null && t.criterionKey !== null,
    );
    if (tagged.length === 0) {
      fail(
        null,
        `The report has ${String(result.tests.length)} test(s) but none is tagged: put "HU-n AC-m" in each test name (for example "HU-1 AC-2 returns 404").`,
      );
    }
    const seen = new Set<string>();
    for (const t of tagged) {
      if (seen.has(t.name)) fail(t.storyKey, `Two tests have the same name: "${t.name}".`);
      seen.add(t.name);
      const story = stories.find((s) => s.key === t.storyKey);
      if (story === undefined) {
        fail(null, `"${t.name}" is tagged ${t.storyKey}, which is not one of the stories.`);
      } else if (!story.criteria.some((c) => c.key === t.criterionKey)) {
        fail(
          story.key,
          `"${t.name}" is tagged ${t.criterionKey}, which ${story.key} does not have.`,
        );
      }
    }
    if (tagged.length > 0) {
      for (const story of stories) {
        for (const criterion of story.criteria) {
          const covered = tagged.some(
            (t) => t.storyKey === story.key && t.criterionKey === criterion.key,
          );
          if (!covered) {
            fail(story.key, `No test is tagged "${story.key} ${criterion.key}".`);
          }
        }
      }
    }
  }

  const ok = issues.length === 0;
  const names: HiddenTestName[] = ok
    ? result.tests.flatMap((t) =>
        t.storyKey !== null && t.criterionKey !== null
          ? [{ storyKey: t.storyKey, criterionKey: t.criterionKey, name: t.name }]
          : [],
      )
    : [];
  return {
    passed,
    failed,
    ok,
    problems: issues.map((i) => (i.storyKey === null ? i.message : `${i.storyKey}: ${i.message}`)),
    names,
    issues,
  };
}
