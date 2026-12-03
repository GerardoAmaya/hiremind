import type { RunnerPurpose, RunnerResult } from '@hiremind/shared';
import type { HiddenTestName } from './challenge-validation.js';

export interface RunEvaluation {
  passed: number;
  failed: number;
  /** null en corridas de calificación (F5): no hay un resultado "esperado". */
  ok: boolean | null;
  /** Diagnóstico para la IA si no cumplió lo esperado (vacío si ok). */
  problems: string[];
}

/**
 * ¿La corrida cumplió lo esperado?
 * - VALIDATE_REFERENCE: corrieron todos los tests ocultos esperados y todos pasaron.
 * - VALIDATE_TEMPLATE: corrieron todos y ningún test de HU pasó (la plantilla vacía no resuelve nada).
 * Un error del runner (instalar, arrancar, tiempo) nunca cumple.
 */
export function evaluateRun(
  purpose: RunnerPurpose,
  result: RunnerResult,
  expected: readonly HiddenTestName[],
): RunEvaluation {
  const passed = result.tests.filter((t) => t.status === 'passed').length;
  const failed = result.tests.length - passed;
  if (purpose === 'GRADE') return { passed, failed, ok: null, problems: [] };

  const problems: string[] = [];
  if (result.outcome === 'error') {
    problems.push(`runner error: ${result.errorCode ?? 'internal'}`);
  }
  const byName = new Map(result.tests.map((t) => [t.name, t]));
  const missing = expected.filter((e) => !byName.has(e.name));
  for (const test of missing.slice(0, 20)) problems.push(`test did not run: ${test.name}`);

  if (purpose === 'VALIDATE_REFERENCE') {
    for (const test of result.tests) {
      if (test.status !== 'passed') {
        problems.push(
          `reference solution fails "${test.name}"${test.message ? `: ${test.message}` : ''}`,
        );
      }
    }
  } else {
    for (const test of result.tests) {
      if (test.storyKey !== null && test.status === 'passed') {
        problems.push(`empty template already passes "${test.name}" (the test checks nothing)`);
      }
    }
  }
  return { passed, failed, ok: problems.length === 0, problems };
}

/** Diagnóstico de una validación fallida, para regenerar (recortado). */
export function runFeedback(
  runs: readonly { purpose: RunnerPurpose; problems: string[]; logTail: string }[],
): string {
  const parts: string[] = ['The validation in the sandbox failed:'];
  for (const run of runs) {
    if (run.problems.length === 0) continue;
    parts.push(`- ${run.purpose}:`);
    for (const problem of run.problems.slice(0, 30)) parts.push(`  - ${problem}`);
    const tail = run.logTail.slice(-1500).trim();
    if (tail.length > 0) parts.push(`  log tail:\n${tail}`);
  }
  return parts.join('\n').slice(0, 6000);
}
