import { HIDDEN_TEST_NAME_PATTERN, type TestCaseResult } from '@hiremind/shared';
import { z } from 'zod';
import { truncate, type Redactor } from './redact.js';

/**
 * Lectura del reporte JSON de vitest y mapeo de cada test a su HU y criterio.
 */

export const TEST_MESSAGE_MAX_CHARS = 500;
export const TEST_NAME_MAX_CHARS = 300;
export const MAX_TEST_CASES = 200;

// Solo los campos que usamos; el resto del reporte se ignora.
const assertionSchema = z.object({
  title: z.string(),
  ancestorTitles: z.array(z.string()).nullish(),
  status: z.string(),
  duration: z.number().nullish(),
  failureMessages: z.array(z.string()).nullish(),
});
const vitestReportSchema = z.object({
  testResults: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      message: z.string().nullish(),
      assertionResults: z.array(assertionSchema),
    }),
  ),
});
export type VitestReport = z.infer<typeof vitestReportSchema>;

export class TestsUnreadableError extends Error {
  constructor(reason: string) {
    super(`tests_unreadable: ${reason}`);
  }
}

export function parseVitestReport(raw: string): VitestReport {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new TestsUnreadableError('report_json');
  }
  const parsed = vitestReportSchema.safeParse(json);
  if (!parsed.success) throw new TestsUnreadableError('report_shape');
  return parsed.data;
}

/** `[HU-n][AC-m] ...` -> claves; nombres fuera de la convención (o HU fuera de 1..3) -> null. */
export function mapTestName(title: string): {
  storyKey: string | null;
  criterionKey: string | null;
} {
  const match = HIDDEN_TEST_NAME_PATTERN.exec(title);
  const story = match?.[1];
  const criterion = match?.[2];
  if (!story || !criterion || !/^[1-3]$/.test(story)) return { storyKey: null, criterionKey: null };
  return { storyKey: `HU-${story}`, criterionKey: `AC-${criterion}` };
}

function mapStatus(status: string): TestCaseResult['status'] {
  if (status === 'passed') return 'passed';
  if (status === 'failed') return 'failed';
  // skipped, pending, todo, disabled
  return 'skipped';
}

/**
 * Convierte el reporte en resultados del contrato. Si ningún test llegó a ejecutarse (error de
 * sintaxis, import roto), los tests son ilegibles: no se puede calificar con cero resultados.
 */
export function toTestCases(report: VitestReport, redact: Redactor): TestCaseResult[] {
  const cases: TestCaseResult[] = [];
  for (const file of report.testResults) {
    for (const a of file.assertionResults) {
      if (cases.length >= MAX_TEST_CASES) break;
      const status = mapStatus(a.status);
      const firstFailure = a.failureMessages?.find((m) => m.trim().length > 0);
      const result: TestCaseResult = {
        ...mapTestName(a.title),
        name: truncate(a.title, TEST_NAME_MAX_CHARS),
        status,
        durationMs: Math.max(0, Math.round(a.duration ?? 0)),
      };
      if (status === 'failed' && firstFailure) {
        result.message = truncate(redact(firstFailure), TEST_MESSAGE_MAX_CHARS);
      }
      cases.push(result);
    }
  }
  if (cases.length === 0) throw new TestsUnreadableError('no_tests_collected');
  return cases;
}

/**
 * GRADE de QA: los tests son DEL CANDIDATO (pueden ser cero, p. ej. si no compilan) y el nombre
 * es `<ruta en el repo> > <describe> > <test>`, único en la corrida: la API empareja referencia y
 * variante por nombre. `mountRoot` es donde la imagen monta los tests (se cambia por `repoDir`).
 */
export function toCandidateTestCases(
  report: VitestReport,
  redact: Redactor,
  opts: { mountRoot: string; repoDir: string },
): { cases: TestCaseResult[]; unloadedFiles: number } {
  const cases: TestCaseResult[] = [];
  const used = new Map<string, number>();
  let unloadedFiles = 0;
  const prefix = opts.mountRoot.endsWith('/') ? opts.mountRoot : `${opts.mountRoot}/`;
  for (const file of report.testResults) {
    if (file.assertionResults.length === 0 && file.status === 'failed') unloadedFiles++;
    const rel = file.name.startsWith(prefix) ? file.name.slice(prefix.length) : file.name;
    const filePath = `${opts.repoDir}/${rel}`;
    for (const a of file.assertionResults) {
      if (cases.length >= MAX_TEST_CASES) break;
      const status = mapStatus(a.status);
      const base = truncate(
        [filePath, ...(a.ancestorTitles ?? []), a.title].join(' > '),
        TEST_NAME_MAX_CHARS - 6,
      );
      // Dos tests con el mismo título en el mismo describe: sufijo estable por orden de aparición.
      const n = (used.get(base) ?? 0) + 1;
      used.set(base, n);
      const firstFailure = a.failureMessages?.find((m) => m.trim().length > 0);
      const result: TestCaseResult = {
        ...mapTestName(a.title),
        name: n === 1 ? base : `${base} (${n})`,
        status,
        durationMs: Math.max(0, Math.round(a.duration ?? 0)),
      };
      if (status === 'failed' && firstFailure) {
        result.message = truncate(redact(firstFailure), TEST_MESSAGE_MAX_CHARS);
      }
      cases.push(result);
    }
  }
  return { cases, unloadedFiles };
}
