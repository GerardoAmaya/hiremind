// Resume el informe JSON de Playwright y comprueba la expectativa de validación.
// Uso: node summarize.mjs <report.json> <reference|template>
//   reference: todos los tests pasan (y hay al menos uno).
//   template:  todo test con nombre [HU-n][AC-m] falla.
// Es el mismo mapeo que debe hacer el runner: título -> HU/AC con HIDDEN_TEST_NAME_PATTERN.
import { readFileSync } from 'node:fs';

const HIDDEN_TEST_NAME_PATTERN = /^\[HU-(\d)\]\[AC-(\d{1,2})\]\s+\S/;

const [reportPath, mode] = process.argv.slice(2);
if (!reportPath || (mode !== 'reference' && mode !== 'template')) {
  console.error('usage: node summarize.mjs <report.json> <reference|template>');
  process.exit(2);
}

const report = JSON.parse(readFileSync(reportPath, 'utf8'));

/** Recorre suites anidadas y devuelve un resultado plano por test. */
function collect(suites, out = []) {
  for (const suite of suites ?? []) {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = t.results?.[t.results.length - 1];
        const raw = last?.status ?? 'skipped';
        const status = raw === 'passed' ? 'passed' : raw === 'skipped' ? 'skipped' : 'failed';
        const match = HIDDEN_TEST_NAME_PATTERN.exec(spec.title);
        out.push({
          storyKey: match ? `HU-${match[1]}` : null,
          criterionKey: match ? `AC-${match[2]}` : null,
          name: spec.title.slice(0, 300),
          status,
          durationMs: Math.max(0, Math.round(last?.duration ?? 0)),
          message: last?.error?.message?.replace(/\u001b\[[0-9;]*m/g, '').slice(0, 500),
        });
      }
    }
    collect(suite.suites, out);
  }
  return out;
}

const tests = collect(report.suites);
const passed = tests.filter((t) => t.status === 'passed').length;
const failed = tests.filter((t) => t.status === 'failed').length;
const totalMs = Math.round(report.stats?.duration ?? 0);

for (const t of tests) {
  console.log(`${t.status.padEnd(7)} ${String(t.durationMs).padStart(6)}ms  ${t.name}`);
}
console.log(`-- ${mode}: ${passed} passed, ${failed} failed, ${tests.length} total, ${totalMs}ms`);

const huTests = tests.filter((t) => t.storyKey !== null);
const ok =
  mode === 'reference'
    ? tests.length > 0 && passed === tests.length
    : huTests.length > 0 && huTests.every((t) => t.status === 'failed');

if (report.errors?.length) {
  console.log(`-- global errors: ${report.errors.length}`);
}
console.log(`-- expectation ${ok ? 'MET' : 'NOT MET'}`);
process.exit(ok ? 0 : 1);
