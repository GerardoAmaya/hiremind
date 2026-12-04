import {
  levelToScore,
  qaBugScore,
  type CaseEvidenceSignals,
  type CommitHeuristics,
  type QaPart,
  type ReviewPart,
  type RunnerResult,
  type StaticPart,
  type StaticSignals,
  type TestsPart,
  type UserStory,
} from '@hiremind/shared';

/**
 * Partes deterministas de la calificación (funciones puras): tests ocultos por HU y criterio,
 * señales estáticas, fallas QA detectadas y método del Excel. Cada una devuelve su vista y un
 * puntaje 0-100 (1 decimal) o null.
 */

const round1 = (n: number): number => Math.round(n * 10) / 10;
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

export interface HiddenTestRef {
  storyKey: string;
  criterionKey: string;
  name: string;
}

export interface RunMeta {
  runId: string | null;
  outcome: TestsPart['outcome'];
  errorCode: string | null;
  durationMs: number | null;
}

/**
 * Tests ocultos -> HU y criterio. El denominador son los tests ESPERADOS (los que la validación
 * registró): un test que no corrió cuenta como fallido. Tests reportados fuera de la lista
 * esperada con `[HU-n][AC-m]` también cuentan (por si la lista vieja no los tenía).
 * Puntaje = tests pasados / tests esperados * 100.
 */
export function scoreHiddenTests(
  stories: readonly UserStory[],
  expected: readonly HiddenTestRef[],
  result: Pick<RunnerResult, 'tests'> | null,
  meta: RunMeta,
): { part: TestsPart; score: number } {
  const reported = new Map((result?.tests ?? []).map((t) => [t.name, t]));
  const all: HiddenTestRef[] = [...expected];
  const expectedNames = new Set(expected.map((e) => e.name));
  for (const t of result?.tests ?? []) {
    if (!expectedNames.has(t.name) && t.storyKey !== null && t.criterionKey !== null) {
      all.push({ storyKey: t.storyKey, criterionKey: t.criterionKey, name: t.name });
    }
  }
  const missing = all.filter((e) => !reported.has(e.name)).map((e) => e.name);
  const storyKeys = [...new Set([...stories.map((s) => s.key), ...all.map((t) => t.storyKey)])];
  const storyParts = storyKeys.map((storyKey) => {
    const tests = all.filter((t) => t.storyKey === storyKey);
    const story = stories.find((s) => s.key === storyKey);
    const criterionKeys = [
      ...new Set([
        ...(story?.criteria.map((c) => c.key) ?? []),
        ...tests.map((t) => t.criterionKey),
      ]),
    ];
    const criteria = criterionKeys
      .map((criterionKey) => {
        const ctests = tests.filter((t) => t.criterionKey === criterionKey);
        const views = ctests.map((t) => {
          const r = reported.get(t.name);
          return {
            name: t.name,
            status: r?.status ?? ('failed' as const),
            ...(r === undefined
              ? { message: 'did not run' }
              : r.message === undefined
                ? {}
                : { message: r.message }),
          };
        });
        const passed = views.filter((v) => v.status === 'passed').length;
        return {
          criterionKey,
          passed,
          total: views.length,
          ratio: views.length === 0 ? 0 : round1((passed / views.length) * 100) / 100,
          tests: views,
        };
      })
      .filter((c) => c.total > 0);
    const passed = criteria.reduce((sum, c) => sum + c.passed, 0);
    const total = criteria.reduce((sum, c) => sum + c.total, 0);
    const ratio = total === 0 ? 0 : passed / total;
    return {
      storyKey,
      title: story?.title ?? storyKey,
      passed,
      total,
      ratio: round1(ratio * 100) / 100,
      status:
        total > 0 && passed === total
          ? ('complete' as const)
          : passed > 0
            ? ('partial' as const)
            : ('failed' as const),
      criteria,
    };
  });
  const passed = storyParts.reduce((sum, s) => sum + s.passed, 0);
  const total = storyParts.reduce((sum, s) => sum + s.total, 0);
  return {
    part: {
      runId: meta.runId,
      outcome: meta.outcome,
      errorCode: meta.errorCode,
      passed,
      failed: total - passed,
      total,
      durationMs: meta.durationMs,
      stories: storyParts,
      missing: missing.slice(0, 200),
    },
    score: total === 0 ? 0 : round1((passed / total) * 100),
  };
}

// ---------------------------------------------------------------------------------------------
// Señales estáticas
// ---------------------------------------------------------------------------------------------

const CONVENTIONAL =
  /^(feat|fix|chore|docs|style|refactor|perf|test|build|ci|revert)(\([\w./-]+\))?!?: \S/;
const VAGUE = /^(wip|update|updates|fix|fixes|changes|stuff|asdf|commit|test|tmp|minor|misc|\.+)$/i;
const LARGE_COMMIT_LINES = 800;

export function commitHeuristics(signals: StaticSignals['commits']): CommitHeuristics | null {
  if (signals === undefined || signals.status !== 'ok') return null;
  const items = signals.items;
  const conventional = items.filter((c) => CONVENTIONAL.test(c.subject)).length;
  const vague = items.filter(
    (c) => c.subject.trim().length < 10 || VAGUE.test(c.subject.trim()),
  ).length;
  const large = items.filter((c) => c.additions + c.deletions > LARGE_COMMIT_LINES).length;
  const times = items.map((c) => Date.parse(c.committedAt)).filter((t) => Number.isFinite(t));
  const span =
    times.length < 2 ? null : Math.round((Math.max(...times) - Math.min(...times)) / 60_000);
  return {
    count: signals.total,
    conventionalRatio: items.length === 0 ? 0 : round1((conventional / items.length) * 100) / 100,
    vagueMessages: vague,
    largeCommits: large,
    spanMinutes: span,
  };
}

/**
 * Puntaje estático (0-100): promedio de los componentes que se pudieron medir, cada uno 0 a 1.
 * - typescript: 1 sin errores; -0.1 por error (mín. 0).
 * - eslint: 1 - 0.05 por error - 0.01 por advertencia (mín. 0).
 * - tests (propios del candidato): sin tests 0.3; con tests, 0.5 + 0.5 * (cobertura/100 si hay,
 *   si no la proporción de tests que pasan).
 * - secrets: 1 sin hallazgos; 0 con cualquier secreto en el repo.
 * - audit: 1 - 0.25 por critical - 0.1 por high (mín. 0).
 * - git: 0.4 * proporción Conventional + 0.3 si hay más de un commit + 0.3 * (1 - vagos/total),
 *   menos 0.1 por commit gigante.
 * null si no hay ninguna señal (p. ej. el runner no las reportó).
 */
export function scoreStatic(signals: StaticSignals | null): {
  part: StaticPart;
  score: number | null;
} {
  const commits = commitHeuristics(signals?.commits);
  const breakdown: StaticPart['breakdown'] = [];
  const ts = signals?.typescript;
  if (ts?.status === 'ok') {
    breakdown.push({
      key: 'typescript',
      score: clamp01(1 - ts.errors * 0.1),
      note: `${String(ts.errors)} errors`,
    });
  }
  const eslint = signals?.eslint;
  if (eslint?.status === 'ok') {
    breakdown.push({
      key: 'eslint',
      score: clamp01(1 - eslint.errors * 0.05 - eslint.warnings * 0.01),
      note: `${String(eslint.errors)} errors, ${String(eslint.warnings)} warnings (${eslint.config} config)`,
    });
  }
  const tests = signals?.candidateTests;
  if (tests !== undefined && tests.status !== 'error') {
    const total = tests.passed + tests.failed;
    const score =
      tests.status === 'skipped' || total === 0
        ? 0.3
        : 0.5 +
          0.5 *
            (tests.lineCoveragePct === null ? tests.passed / total : tests.lineCoveragePct / 100);
    breakdown.push({
      key: 'tests',
      score: clamp01(score),
      note:
        total === 0
          ? 'no tests'
          : `${String(tests.passed)}/${String(total)} passing${tests.lineCoveragePct === null ? '' : `, ${String(tests.lineCoveragePct)}% lines`}`,
    });
  }
  const secrets = signals?.secrets;
  if (secrets?.status === 'ok') {
    breakdown.push({
      key: 'secrets',
      score: secrets.total === 0 ? 1 : 0,
      note: `${String(secrets.total)} findings`,
    });
  }
  const audit = signals?.npmAudit;
  if (audit?.status === 'ok') {
    breakdown.push({
      key: 'audit',
      score: clamp01(1 - audit.critical * 0.25 - audit.high * 0.1),
      note: `${String(audit.critical)} critical, ${String(audit.high)} high`,
    });
  }
  if (commits !== null) {
    const vagueRatio = commits.count === 0 ? 1 : commits.vagueMessages / Math.max(1, commits.count);
    const score =
      0.4 * commits.conventionalRatio +
      (commits.count > 1 ? 0.3 : 0) +
      0.3 * (1 - clamp01(vagueRatio)) -
      0.1 * commits.largeCommits;
    breakdown.push({
      key: 'git',
      score: round1(clamp01(score) * 100) / 100,
      note: `${String(commits.count)} commits`,
    });
  }
  const score =
    breakdown.length === 0
      ? null
      : round1((breakdown.reduce((sum, b) => sum + b.score, 0) / breakdown.length) * 100);
  return { part: { signals, commits, breakdown }, score };
}

/** Señales en líneas cortas para el prompt del code review (sin secretos: solo ruta:línea y regla). */
export function signalLines(signals: StaticSignals | null, part: StaticPart): string[] {
  if (signals === null) return ['No static signals were reported.'];
  const lines: string[] = [];
  if (signals.typescript !== undefined) {
    lines.push(
      `TypeScript (${signals.typescript.status}): ${String(signals.typescript.errors)} errors`,
    );
    for (const d of signals.typescript.diagnostics.slice(0, 10)) {
      lines.push(`  ${d.path}:${String(d.line)} ${d.code} ${d.message}`);
    }
  }
  if (signals.eslint !== undefined) {
    lines.push(
      `ESLint (${signals.eslint.status}, ${signals.eslint.config} config): ${String(signals.eslint.errors)} errors, ${String(signals.eslint.warnings)} warnings`,
    );
    for (const m of signals.eslint.messages.slice(0, 10)) {
      lines.push(`  ${m.path}:${String(m.line)} ${m.ruleId ?? ''} ${m.message}`);
    }
  }
  if (signals.candidateTests !== undefined) {
    const t = signals.candidateTests;
    lines.push(
      `Candidate tests (${t.status}): ${String(t.passed)} passed, ${String(t.failed)} failed, coverage ${t.lineCoveragePct === null ? 'n/a' : `${String(t.lineCoveragePct)}%`}`,
    );
  }
  if (signals.secrets !== undefined) {
    lines.push(
      `Secrets scan (${signals.secrets.status}): ${String(signals.secrets.total)} findings`,
    );
    for (const h of signals.secrets.hits.slice(0, 10))
      lines.push(`  ${h.path}:${String(h.line)} ${h.rule}`);
  }
  if (signals.npmAudit !== undefined) {
    const a = signals.npmAudit;
    lines.push(`npm audit (${a.status}): ${String(a.critical)} critical, ${String(a.high)} high`);
  }
  if (part.commits !== null) {
    lines.push(
      `Git: ${String(part.commits.count)} commits, ${String(Math.round(part.commits.conventionalRatio * 100))}% conventional, ${String(part.commits.vagueMessages)} vague, ${String(part.commits.largeCommits)} very large`,
    );
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// QA
// ---------------------------------------------------------------------------------------------

export interface QaBugRef {
  key: string;
  title: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  storyKey: string;
  criterionKey: string;
}

/**
 * GRADE de QA: los tests del candidato contra la referencia (`tests`) y contra cada variante de
 * una sola falla (`variants`).
 * - Falso positivo: test que falla contra la referencia (la app correcta).
 * - Falla detectada: algún test que PASÓ en la referencia y FALLA en la variante (emparejados por
 *   nombre). Una variante con error o timeout no cuenta como detectada.
 * Puntaje con `qaBugScore` (severidad - falsos positivos).
 */
export function scoreQa(
  bugs: readonly QaBugRef[],
  result: Pick<RunnerResult, 'tests' | 'variants' | 'outcome' | 'errorCode'> | null,
  meta: Pick<RunMeta, 'runId' | 'outcome' | 'errorCode'>,
): { part: Omit<QaPart, 'report'>; score: number } {
  const reference = result?.outcome === 'completed' ? result.tests : [];
  const passedOnReference = new Set(
    reference.filter((t) => t.status === 'passed').map((t) => t.name),
  );
  const falsePositives = reference
    .filter((t) => t.status === 'failed')
    .map((t) => ({ name: t.name, message: t.message ?? null }));
  const variants = new Map((result?.variants ?? []).map((v) => [v.key, v]));
  const views = bugs.map((bug) => {
    const variant = variants.get(bug.key);
    const usable =
      variant !== undefined && variant.outcome === 'completed' && result?.outcome === 'completed';
    const caughtBy = usable
      ? variant.tests
          .filter((t) => t.status === 'failed' && passedOnReference.has(t.name))
          .map((t) => t.name)
      : [];
    return {
      ...bug,
      caught: caughtBy.length > 0,
      caughtBy: caughtBy.slice(0, 10),
      variantError:
        variant === undefined
          ? result === null
            ? 'not_run'
            : 'not_reported'
          : variant.outcome === 'error'
            ? (variant.errorCode ?? 'internal')
            : null,
    };
  });
  const math = qaBugScore(views, falsePositives.length);
  return {
    part: {
      runId: meta.runId,
      outcome: meta.outcome,
      errorCode: meta.errorCode,
      candidateTests: reference.length,
      bugs: views,
      falsePositives: falsePositives.slice(0, 100),
      caughtWeight: math.caughtWeight,
      totalWeight: math.totalWeight,
      penalty: math.penalty,
    },
    score: math.score,
  };
}

// ---------------------------------------------------------------------------------------------
// IA -> puntajes
// ---------------------------------------------------------------------------------------------

/** Code review: promedio de los niveles con evidencia (1-4 -> 0-100). null si ninguno. */
export function scoreReview(dimensions: ReviewPart['dimensions']): number | null {
  const levels = dimensions.map((d) => d.level).filter((l): l is number => l !== null);
  if (levels.length === 0) return null;
  return levelToScore(levels.reduce((a, b) => a + b, 0) / levels.length);
}

/**
 * Rúbrica: promedio ponderado por peso. Un criterio sin nivel (sin evidencia verificada) cuenta
 * como 0: sin cita no hay crédito. null solo si no hay pesos.
 */
export function scoreRubric(
  criteria: readonly { weight: number; level: number | null }[],
): number | null {
  const weighted = criteria.filter((c) => c.weight > 0);
  const weight = weighted.reduce((sum, c) => sum + c.weight, 0);
  if (weight === 0) return null;
  return round1(
    weighted.reduce(
      (sum, c) => sum + (c.level === null ? 0 : c.weight * levelToScore(c.level)),
      0,
    ) / weight,
  );
}

/** Proporción cubierta (puntos clave o trampas) * 100; null si la lista está vacía. */
export function scoreCoverage(
  items: readonly { covered?: boolean; detected?: boolean }[],
): number | null {
  if (items.length === 0) return null;
  const hit = items.filter((i) => i.covered === true || i.detected === true).length;
  return round1((hit / items.length) * 100);
}

/** BUGS.md: filas emparejadas a fallas distintas / fallas sembradas * 100 (0 sin reporte). */
export function scoreBugReport(
  matches: readonly { bugKey: string | null }[],
  bugCount: number,
): number {
  if (bugCount === 0) return 0;
  const distinct = new Set(matches.map((m) => m.bugKey).filter((k): k is string => k !== null));
  return round1((Math.min(distinct.size, bugCount) / bugCount) * 100);
}

/**
 * Método en el Excel de trabajo (CASE): 70 por fórmulas (proporción de celdas con fórmula, plena
 * desde el 30%), 20 si usa tablas dinámicas o tablas, 10 si no tiene vínculos externos. 0 sin Excel.
 */
export function scoreCaseEvidence(signals: CaseEvidenceSignals | null): number {
  if (signals === null) return 0;
  const formulas = clamp01(signals.formulaRatio / 0.3) * 70;
  const structure = signals.pivotTables + signals.tables > 0 ? 20 : 0;
  const links = signals.externalLinks === 0 ? 10 : 0;
  return round1(formulas + structure + links);
}
