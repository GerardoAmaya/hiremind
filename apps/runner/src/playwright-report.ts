import type { TestCaseResult } from '@hiremind/shared';
import { z } from 'zod';
import { truncate, type Redactor } from './redact.js';
import {
  mapTestName,
  MAX_TEST_CASES,
  TEST_MESSAGE_MAX_CHARS,
  TEST_NAME_MAX_CHARS,
  TestsUnreadableError,
} from './report.js';

/**
 * Lectura del reporte JSON de Playwright (plantilla FULLSTACK) y mapeo de cada test a su HU y
 * criterio. Mismo mapeo que fixtures/sample-fullstack/summarize.mjs, tipado y validado con Zod.
 */

// Solo los campos que usamos; el resto del reporte se ignora.
const errorSchema = z.object({ message: z.string().nullish() });
const resultSchema = z.object({
  status: z.string().nullish(),
  duration: z.number().nullish(),
  error: errorSchema.nullish(),
  errors: z.array(errorSchema).nullish(),
});
const specSchema = z.object({
  title: z.string(),
  tests: z.array(z.object({ results: z.array(resultSchema).nullish() })).nullish(),
});

interface PlaywrightSuite {
  specs?: z.infer<typeof specSchema>[] | null | undefined;
  suites?: PlaywrightSuite[] | null | undefined;
}
const suiteSchema: z.ZodType<PlaywrightSuite> = z.lazy(() =>
  z.object({
    specs: z.array(specSchema).nullish(),
    suites: z.array(suiteSchema).nullish(),
  }),
);
const playwrightReportSchema = z.object({
  suites: z.array(suiteSchema),
  errors: z.array(errorSchema).nullish(),
});
export type PlaywrightReport = z.infer<typeof playwrightReportSchema>;

// Códigos de color/cursor ANSI que Playwright mete en los mensajes de error.
// eslint-disable-next-line no-control-regex -- se buscan justamente caracteres de control
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

export function parsePlaywrightReport(raw: string): PlaywrightReport {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new TestsUnreadableError('report_json');
  }
  const parsed = playwrightReportSchema.safeParse(json);
  if (!parsed.success) throw new TestsUnreadableError('report_shape');
  return parsed.data;
}

/** passed -> passed; skipped (o sin ejecutar) -> skipped; failed/timedOut/interrupted -> failed. */
function mapStatus(status: string | null | undefined): TestCaseResult['status'] {
  if (status === 'passed') return 'passed';
  if (!status || status === 'skipped') return 'skipped';
  return 'failed';
}

export function playwrightToTestCases(
  report: PlaywrightReport,
  redact: Redactor,
): TestCaseResult[] {
  const cases: TestCaseResult[] = [];
  const walk = (suites: readonly PlaywrightSuite[] | null | undefined): void => {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        for (const t of spec.tests ?? []) {
          if (cases.length >= MAX_TEST_CASES) return;
          // Sin reintentos (retries: 0) hay un resultado; si hubiera más, manda el último.
          const last = t.results?.at(-1);
          const status = mapStatus(last?.status);
          const result: TestCaseResult = {
            ...mapTestName(spec.title),
            name: truncate(spec.title, TEST_NAME_MAX_CHARS),
            status,
            durationMs: Math.max(0, Math.round(last?.duration ?? 0)),
          };
          const message = last?.error?.message ?? last?.errors?.find((e) => e.message)?.message;
          if (status === 'failed' && message?.trim()) {
            result.message = truncate(redact(message.replace(ANSI, '')), TEST_MESSAGE_MAX_CHARS);
          }
          cases.push(result);
        }
      }
      walk(suite.suites);
    }
  };
  walk(report.suites);
  // Un archivo que no compila deja el reporte sin tests y con `errors`: no se puede calificar.
  if (cases.length === 0) throw new TestsUnreadableError('no_tests_collected');
  return cases;
}
