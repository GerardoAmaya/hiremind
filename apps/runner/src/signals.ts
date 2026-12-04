import {
  repoFilePathSchema,
  STATIC_SIGNALS_MAX_ITEMS,
  staticSignalsSchema,
  type StaticSignals,
} from '@hiremind/shared';
import { z } from 'zod';
import { truncate, type Redactor } from './redact.js';

/**
 * Lectura de lo que producen las herramientas de las señales estáticas (tsc, ESLint, npm audit y
 * los tests del candidato). Funciones puras: la ejecución (en contenedores) vive en grade.ts.
 * Todo texto que sale (mensajes de diagnóstico) pasa por el redactor y se recorta.
 */

type Section<K extends keyof StaticSignals> = NonNullable<StaticSignals[K]>;
export type TypescriptSignal = Section<'typescript'>;
export type EslintSignal = Section<'eslint'>;
export type CandidateTestsSignal = Section<'candidateTests'>;
export type NpmAuditSignal = Section<'npmAudit'>;

const MESSAGE_MAX = 300;
/** Dónde se monta el workspace en los contenedores (rutas absolutas -> relativas al repo). */
const WORKSPACE_PREFIX = '/app/';

function repoPath(raw: string): string | null {
  const rel = raw.startsWith(WORKSPACE_PREFIX) ? raw.slice(WORKSPACE_PREFIX.length) : raw;
  return repoFilePathSchema.safeParse(rel).success ? rel : null;
}

// ---------------------------------------------------------------------------------------------
// TypeScript
// ---------------------------------------------------------------------------------------------

/** tsconfig del repo que se revisan (raíz): `tsconfig.json` y `tsconfig.<algo>.json`. */
export const TSCONFIG_NAME = /^tsconfig(?:\.[A-Za-z0-9_-]{1,40})?\.json$/;
export const TSCONFIG_MAX_PROJECTS = 3;

/** Orden estable: `tsconfig.json` primero; fuera los de solo build (`tsconfig.build.json`). */
export function pickTsconfigs(rootEntries: readonly string[]): string[] {
  return rootEntries
    .filter((n) => TSCONFIG_NAME.test(n) && n !== 'tsconfig.build.json')
    .sort((a, b) => (a === 'tsconfig.json' ? -1 : b === 'tsconfig.json' ? 1 : a.localeCompare(b)))
    .slice(0, TSCONFIG_MAX_PROJECTS);
}

const TSC_LINE = /^(.+?)\((\d+),(\d+)\): error (TS\d{1,5}): (.*)$/;
const TSC_GLOBAL = /^error (TS\d{1,5}): /;

/**
 * Salida de `tsc --noEmit --pretty false` de uno o varios proyectos. Los diagnósticos repetidos
 * entre proyectos (archivos compartidos) cuentan una vez.
 */
export function parseTscOutputs(
  runs: readonly { stdout: string; code: number | null; timedOut: boolean }[],
  redact: Redactor,
): TypescriptSignal {
  const seen = new Set<string>();
  const diagnostics: TypescriptSignal['diagnostics'] = [];
  let errors = 0;
  let failed = false;
  for (const run of runs) {
    let parsed = 0;
    for (const line of run.stdout.split(/\r?\n/)) {
      const m = TSC_LINE.exec(line);
      if (m) {
        parsed++;
        const [, file = '', ln = '1', , code = '', message = ''] = m;
        const key = `${file}:${ln}:${code}:${message}`;
        if (seen.has(key)) continue;
        seen.add(key);
        errors++;
        const p = repoPath(file);
        if (p && diagnostics.length < STATIC_SIGNALS_MAX_ITEMS) {
          diagnostics.push({
            path: p,
            line: Math.max(1, Number(ln)),
            code,
            message: truncate(redact(message), MESSAGE_MAX),
          });
        }
      } else if (TSC_GLOBAL.test(line)) {
        parsed++;
        errors++;
      }
    }
    // Sin diagnósticos legibles y con código distinto de 0 (o cortado): la herramienta falló.
    if (run.timedOut || run.code === null || (run.code !== 0 && parsed === 0)) failed = true;
  }
  return { status: failed && errors === 0 ? 'error' : 'ok', errors, diagnostics };
}

// ---------------------------------------------------------------------------------------------
// ESLint (lo escribe docker/signals/lint.mjs)
// ---------------------------------------------------------------------------------------------

const lintFileSchema = z.object({
  config: z.enum(['repo', 'default']),
  errors: z.number().int().nonnegative(),
  warnings: z.number().int().nonnegative(),
  messages: z
    .array(
      z.object({
        path: z.string(),
        line: z.number(),
        ruleId: z.string().nullable(),
        severity: z.enum(['error', 'warning']),
        message: z.string(),
      }),
    )
    .max(1000),
});

export function parseEslintReport(raw: string, redact: Redactor): EslintSignal {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return eslintError();
  }
  const parsed = lintFileSchema.safeParse(json);
  if (!parsed.success) return eslintError();
  const { config, errors, warnings } = parsed.data;
  const messages: EslintSignal['messages'] = [];
  for (const m of parsed.data.messages) {
    const p = repoPath(m.path);
    if (!p || messages.length >= STATIC_SIGNALS_MAX_ITEMS) continue;
    messages.push({
      path: p,
      line: Math.max(1, Math.trunc(m.line)),
      ruleId: m.ruleId === null ? null : truncate(m.ruleId, 100),
      severity: m.severity,
      message: truncate(redact(m.message), MESSAGE_MAX),
    });
  }
  return { status: 'ok', config, errors, warnings, messages };
}

export function eslintError(): EslintSignal {
  return { status: 'error', config: 'default', errors: 0, warnings: 0, messages: [] };
}

// ---------------------------------------------------------------------------------------------
// npm audit
// ---------------------------------------------------------------------------------------------

const auditSchema = z.object({
  metadata: z.object({
    vulnerabilities: z.object({
      critical: z.number().int().nonnegative(),
      high: z.number().int().nonnegative(),
      moderate: z.number().int().nonnegative(),
      low: z.number().int().nonnegative(),
    }),
  }),
});

/** `npm audit --json`: sale con código 1 si hay hallazgos, así que solo cuenta el JSON. */
export function parseAuditOutput(stdout: string): NpmAuditSignal {
  try {
    const parsed = auditSchema.safeParse(JSON.parse(stdout));
    if (parsed.success) return { status: 'ok', ...parsed.data.metadata.vulnerabilities };
  } catch {
    // JSON inválido o cortado: abajo.
  }
  return auditError();
}

export function auditError(): NpmAuditSignal {
  return { status: 'error', critical: 0, high: 0, moderate: 0, low: 0 };
}

// ---------------------------------------------------------------------------------------------
// Tests propios del candidato
// ---------------------------------------------------------------------------------------------

export type TestRunner = 'vitest' | 'jest';
export type CoverageProvider = 'v8' | 'istanbul' | null;

/** Archivo del reporte y carpeta de cobertura dentro del montaje `/out` del contenedor. */
export const CANDIDATE_REPORT = 'candidate-tests.json';
export const CANDIDATE_COVERAGE_DIR = 'coverage';

/**
 * Qué corre `npm test`. Solo vitest y jest (sus reportes JSON comparten forma); otro runner o el
 * script por defecto de npm -> null (señal `skipped`).
 */
export function detectTestRunner(packageJson: string): TestRunner | null {
  let pkg: unknown;
  try {
    pkg = JSON.parse(packageJson);
  } catch {
    return null;
  }
  const scripts = (pkg as { scripts?: unknown }).scripts;
  const test =
    scripts && typeof scripts === 'object' ? (scripts as Record<string, unknown>).test : undefined;
  if (typeof test !== 'string' || /no test specified/.test(test)) return null;
  if (/\bvitest\b/.test(test)) return 'vitest';
  if (/\bjest\b/.test(test)) return 'jest';
  return null;
}

/**
 * `npm test -- <flags>`: el script es del candidato (corre en el sandbox, sin red); los flags son
 * fijos. La cobertura solo se pide si el proveedor está instalado (si no, vitest falla).
 */
export function candidateTestCommand(
  runner: TestRunner,
  coverage: CoverageProvider,
  outMount: string,
): string[] {
  const report = `${outMount}/${CANDIDATE_REPORT}`;
  const coverageDir = `${outMount}/${CANDIDATE_COVERAGE_DIR}`;
  if (runner === 'vitest') {
    return [
      'npm',
      'test',
      '--',
      '--reporter=json',
      `--outputFile=${report}`,
      ...(coverage
        ? [
            '--coverage.enabled=true',
            `--coverage.provider=${coverage}`,
            '--coverage.reporter=json-summary',
            `--coverage.reportsDirectory=${coverageDir}`,
          ]
        : []),
    ];
  }
  return [
    'npm',
    'test',
    '--',
    '--json',
    `--outputFile=${report}`,
    '--watchAll=false',
    '--coverage',
    '--coverageReporters=json-summary',
    `--coverageDirectory=${coverageDir}`,
  ];
}

const testsReportSchema = z.object({
  numPassedTests: z.number().int().nonnegative(),
  numFailedTests: z.number().int().nonnegative(),
  numPendingTests: z.number().int().nonnegative().optional(),
  numTodoTests: z.number().int().nonnegative().optional(),
});
const coverageSchema = z.object({
  total: z.object({ lines: z.object({ pct: z.union([z.number(), z.string()]) }) }),
});

export function parseCandidateTests(
  reportRaw: string | null,
  coverageRaw: string | null,
): CandidateTestsSignal {
  let report: z.infer<typeof testsReportSchema> | null = null;
  try {
    const parsed = testsReportSchema.safeParse(JSON.parse(reportRaw ?? ''));
    if (parsed.success) report = parsed.data;
  } catch {
    report = null;
  }
  if (!report) return candidateTestsError();
  let lineCoveragePct: number | null = null;
  if (coverageRaw !== null) {
    try {
      const parsed = coverageSchema.safeParse(JSON.parse(coverageRaw));
      const pct = parsed.success ? Number(parsed.data.total.lines.pct) : NaN;
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) lineCoveragePct = pct;
    } catch {
      lineCoveragePct = null;
    }
  }
  return {
    status: 'ok',
    passed: report.numPassedTests,
    failed: report.numFailedTests,
    skipped: (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0),
    lineCoveragePct,
  };
}

export function candidateTestsError(status: 'error' | 'skipped' = 'error'): CandidateTestsSignal {
  return { status, passed: 0, failed: 0, skipped: 0, lineCoveragePct: null };
}

// ---------------------------------------------------------------------------------------------
// Ensamblado final
// ---------------------------------------------------------------------------------------------

/**
 * Valida cada sección con el contrato. Una sección inválida (no debería pasar) se descarta sola
 * en vez de tumbar el resultado completo: el callback igual tiene que llegar.
 */
export function finalizeSignals(signals: StaticSignals): {
  signals: StaticSignals;
  dropped: string[];
} {
  const out: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(signals)) {
    if (value === undefined) continue;
    if (staticSignalsSchema.safeParse({ [key]: value }).success) out[key] = value;
    else dropped.push(key);
  }
  return { signals: staticSignalsSchema.parse(out), dropped };
}

/** Línea de log de cada señal (solo conteos, nunca mensajes ni valores). */
export function describeSignals(s: StaticSignals): string[] {
  const lines: string[] = [];
  if (s.typescript)
    lines.push(`typescript: ${s.typescript.status}, ${s.typescript.errors} error(s)`);
  if (s.eslint) {
    lines.push(
      `eslint (${s.eslint.config}): ${s.eslint.status}, ${s.eslint.errors} error(s), ${s.eslint.warnings} warning(s)`,
    );
  }
  if (s.candidateTests) {
    const c = s.candidateTests;
    const cov = c.lineCoveragePct === null ? 'n/a' : `${c.lineCoveragePct}%`;
    lines.push(
      `candidate tests: ${c.status}, ${c.passed} passed, ${c.failed} failed, ${c.skipped} skipped, line coverage ${cov}`,
    );
  }
  if (s.secrets) {
    const rules = [...new Set(s.secrets.hits.map((h) => h.rule))].join(', ');
    lines.push(
      `secrets: ${s.secrets.status}, ${s.secrets.total} hit(s)${rules ? ` (${rules})` : ''}`,
    );
  }
  if (s.npmAudit) {
    const a = s.npmAudit;
    lines.push(`npm audit: ${a.status}, critical ${a.critical}, high ${a.high}`);
  }
  if (s.commits) lines.push(`commits: ${s.commits.status}, ${s.commits.total} commit(s)`);
  return lines;
}
