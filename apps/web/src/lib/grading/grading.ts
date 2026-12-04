import {
  AI_GRADE_PARTS,
  GRADE_EVENTS_MAX,
  QA_FALSE_POSITIVE_MAX_RATIO,
  QA_FALSE_POSITIVE_PENALTY,
  QA_SEVERITY_WEIGHTS,
  type ChallengeTemplateKey,
  type CodeReviewComment,
  type DiffFile,
  type DiffLine,
  type GradeEvent,
  type GradePartKey,
  type GradePartSummary,
  type GradeStatus,
  type GradeStep,
  type GradeView,
  type QaPart,
  type ReviewSeverity,
} from '@hiremind/shared';

/** La web sondea los eventos cada ~2 s mientras la calificación esté PENDING o RUNNING. */
export const GRADE_POLL_MS = 2_000;

export function isLiveGrade(status: GradeStatus): boolean {
  return status === 'PENDING' || status === 'RUNNING';
}

/** Familia de plantilla: decide qué pestañas y qué pasos de la terminal se muestran. */
export type GradeFamily = 'code' | 'qa' | 'deliverable' | 'case';

export function gradeFamily(template: ChallengeTemplateKey): GradeFamily {
  switch (template) {
    case 'API':
    case 'FULLSTACK':
      return 'code';
    case 'QA':
      return 'qa';
    case 'PRODUCT':
    case 'HR':
      return 'deliverable';
    case 'ACCOUNTING':
    case 'AUDIT':
      return 'case';
  }
}

/** Une eventos nuevos con los ya vistos: sin duplicados por seq, en orden y con el tope del contrato. */
export function mergeEvents(
  previous: readonly GradeEvent[],
  incoming: readonly GradeEvent[],
): GradeEvent[] {
  const bySeq = new Map<number, GradeEvent>();
  for (const event of previous) bySeq.set(event.seq, event);
  for (const event of incoming) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-GRADE_EVENTS_MAX);
}

/** Pasos esperados por familia (pr_posted solo aparece si llegó su evento). */
export const GRADE_STEPS: Readonly<Record<GradeFamily, readonly GradeStep[]>> = {
  code: [
    'queued',
    'runner_dispatched',
    'runner_completed',
    'tests_scored',
    'static_scored',
    'diff_fetched',
    'ai_review',
    'finalized',
  ],
  qa: [
    'queued',
    'runner_dispatched',
    'runner_completed',
    'diff_fetched',
    'ai_review',
    'bug_report',
    'finalized',
  ],
  deliverable: ['queued', 'rubric', 'finalized'],
  case: ['queued', 'case_scored', 'rubric', 'finalized'],
};

export type StepState = 'done' | 'active' | 'pending' | 'failed' | 'warn';

export interface StepRow {
  readonly step: GradeStep;
  readonly state: StepState;
  /** Mensaje del último evento de ese paso (fijo de la API, sin datos personales). */
  readonly message: string | null;
}

/**
 * Pasos con su estado a partir de los eventos: un paso con evento está hecho (warn si su último
 * evento fue de advertencia); el primero sin evento es el activo mientras se califica; si llegó
 * `failed`, el activo queda en FAIL. Los pasos que llegan fuera de la lista (pr_posted) se insertan
 * antes de `finalized`.
 */
export function stepTrack(
  family: GradeFamily,
  events: readonly GradeEvent[],
  status: GradeStatus,
): StepRow[] {
  const last = new Map<GradeStep, GradeEvent>();
  for (const event of events) last.set(event.step, event);
  const steps = [...GRADE_STEPS[family]];
  if (last.has('pr_posted') && !steps.includes('pr_posted')) {
    steps.splice(steps.indexOf('finalized'), 0, 'pr_posted');
  }
  const failed = status === 'FAILED' || last.has('failed');
  const live = isLiveGrade(status);
  let activeAssigned = false;
  return steps.map((step) => {
    const event = last.get(step);
    if (event) {
      const state: StepState =
        event.level === 'error' ? 'failed' : event.level === 'warn' ? 'warn' : 'done';
      return { step, state, message: event.message };
    }
    if (!activeAssigned && (live || failed)) {
      activeAssigned = true;
      return {
        step,
        state: failed ? 'failed' : 'active',
        message: failed ? (last.get('failed')?.message ?? null) : null,
      };
    }
    return { step, state: 'pending', message: null };
  });
}

/** Partes con IA que no entraron (presupuesto, cuota, salida inválida) con su código controlado. */
export function skippedAiParts(
  grade: GradeView,
): { key: GradePartKey; errorCode: string | null }[] {
  const codeFor = (key: GradePartKey): string | null => {
    switch (key) {
      case 'review':
        return grade.review?.errorCode ?? null;
      case 'bugReport':
        return grade.qa?.report.errorCode ?? null;
      case 'rubric':
      case 'insights':
      case 'traps':
        return grade.rubric?.errorCode ?? null;
      case 'caseWriting':
        return grade.case?.writing?.errorCode ?? null;
      default:
        return null;
    }
  };
  return grade.parts
    .filter((p) => p.status !== 'ok' && AI_GRADE_PARTS.includes(p.key))
    .map((p) => ({ key: p.key, errorCode: codeFor(p.key) }));
}

export type ScoreTone = 'pass' | 'amber' | 'fail' | 'muted';

export function gradeTone(score: number | null): ScoreTone {
  if (score === null) return 'muted';
  if (score >= 70) return 'pass';
  if (score >= 45) return 'amber';
  return 'fail';
}

export interface PartLedgerRow {
  readonly key: GradePartKey;
  readonly weight: number;
  readonly status: GradePartSummary['status'];
  readonly score: number | null;
  /** Peso renormalizado sobre las partes con puntaje (igual a `weight` si no falta ninguna). */
  readonly effectiveWeight: number;
  /** Puntos que aporta al total (score * peso efectivo / 100), 1 decimal. */
  readonly contribution: number | null;
}

/** Libro de partes: peso, peso efectivo y aporte, con la misma regla que `overallGradeScore`. */
export function partLedger(parts: readonly GradePartSummary[]): PartLedgerRow[] {
  const scoredWeight = parts
    .filter((p) => p.score !== null && p.weight > 0)
    .reduce((sum, p) => sum + p.weight, 0);
  return parts.map((p) => {
    const effectiveWeight =
      p.score === null || scoredWeight === 0 ? 0 : (p.weight / scoredWeight) * 100;
    return {
      key: p.key,
      weight: p.weight,
      status: p.status,
      score: p.score,
      effectiveWeight: Math.round(effectiveWeight * 10) / 10,
      contribution:
        p.score === null ? null : Math.round(((p.score * effectiveWeight) / 100) * 10) / 10,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Code review: comentarios, diff y navegación
// ---------------------------------------------------------------------------------------------

export const REVIEW_SEVERITIES: readonly ReviewSeverity[] = ['HIGH', 'MEDIUM', 'LOW', 'INFO'];

/** Nivel del chip de severidad (INFO = 0 segmentos). */
export function reviewSeverityLevel(severity: ReviewSeverity): 0 | 1 | 2 | 3 {
  return severity === 'HIGH' ? 3 : severity === 'MEDIUM' ? 2 : severity === 'LOW' ? 1 : 0;
}

/** Números de línea NUEVOS presentes en el diff del archivo (añadidas o de contexto). */
export function newLinesOf(file: DiffFile): Set<number> {
  const lines = new Set<number>();
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) if (line.newLine !== null) lines.add(line.newLine);
  }
  return lines;
}

export interface PlacedComment extends CodeReviewComment {
  /** Índice del archivo en el diff (-1 si el archivo no está en el diff mostrado). */
  readonly fileIndex: number;
  /** true si la línea está en los hunks mostrados (si no, va arriba del archivo). */
  readonly anchored: boolean;
}

/**
 * Comentarios en el orden de lectura del diff: por archivo (orden del diff) y por línea.
 * Los de archivos fuera del diff mostrado van al final.
 */
export function placeComments(
  comments: readonly CodeReviewComment[],
  files: readonly DiffFile[],
): PlacedComment[] {
  const indexByPath = new Map(files.map((f, i) => [f.path, i]));
  const linesByFile = files.map(newLinesOf);
  return comments
    .map((c) => {
      const fileIndex = indexByPath.get(c.path) ?? -1;
      const anchored = fileIndex >= 0 && (linesByFile[fileIndex]?.has(c.line) ?? false);
      return { ...c, fileIndex, anchored };
    })
    .sort((a, b) => {
      const fa = a.fileIndex < 0 ? Number.MAX_SAFE_INTEGER : a.fileIndex;
      const fb = b.fileIndex < 0 ? Number.MAX_SAFE_INTEGER : b.fileIndex;
      return fa - fb || a.line - b.line || a.path.localeCompare(b.path);
    });
}

export function filterBySeverity<T extends { severity: ReviewSeverity }>(
  comments: readonly T[],
  severities: readonly ReviewSeverity[],
): T[] {
  const allowed = new Set(severities);
  return comments.filter((c) => allowed.has(c.severity));
}

/** Siguiente índice con j/k: cíclico; sin selección, j va al primero y k al último. */
export function stepIndex(current: number | null, total: number, delta: 1 | -1): number | null {
  if (total === 0) return null;
  if (current === null || current < 0 || current >= total) return delta === 1 ? 0 : total - 1;
  return (current + delta + total) % total;
}

export type DiffRow =
  | { readonly kind: 'hunk'; readonly key: string; readonly header: string }
  | { readonly kind: 'line'; readonly key: string; readonly line: DiffLine };

/** Filas planas del archivo (cabecera de hunk + líneas) para paginar sin recorrer hunks. */
export function diffRows(file: DiffFile): DiffRow[] {
  const rows: DiffRow[] = [];
  file.hunks.forEach((hunk, h) => {
    rows.push({ kind: 'hunk', key: `h${h}`, header: hunk.header });
    hunk.lines.forEach((line, l) => {
      rows.push({ kind: 'line', key: `h${h}-l${l}`, line });
    });
  });
  return rows;
}

/** Filas por página del visor (un archivo tiene como mucho 600 líneas en el contrato). */
export const DIFF_PAGE_ROWS = 200;

/** Cuántas filas hay que mostrar para que la línea NUEVA `line` sea visible. */
export function rowsToShowLine(rows: readonly DiffRow[], line: number, shown: number): number {
  const index = rows.findIndex((r) => r.kind === 'line' && r.line.newLine === line);
  if (index < 0 || index < shown) return shown;
  return Math.min(rows.length, Math.ceil((index + 1) / DIFF_PAGE_ROWS) * DIFF_PAGE_ROWS);
}

export interface FileTreeNode {
  readonly name: string;
  readonly path: string;
  readonly children: FileTreeNode[];
  /** Índice en el diff si es archivo; null si es carpeta. */
  readonly fileIndex: number | null;
}

/**
 * Árbol de carpetas del diff. Las carpetas con un solo hijo carpeta se comprimen (`src/app`),
 * como en GitHub. Carpetas primero, luego archivos, por nombre.
 */
export function buildFileTree(files: readonly DiffFile[]): FileTreeNode[] {
  interface Mutable {
    name: string;
    path: string;
    children: Map<string, Mutable>;
    fileIndex: number | null;
  }
  const root: Mutable = { name: '', path: '', children: new Map(), fileIndex: null };
  files.forEach((file, index) => {
    const parts = file.path.split('/');
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join('/');
      const isFile = i === parts.length - 1;
      const key = isFile ? `f:${part}` : `d:${part}`;
      let child = node.children.get(key);
      if (!child) {
        child = { name: part, path, children: new Map(), fileIndex: isFile ? index : null };
        node.children.set(key, child);
      }
      node = child;
    });
  });
  const freeze = (node: Mutable): FileTreeNode => {
    let current = node;
    let name = node.name;
    // Comprime cadenas de carpetas con un único hijo carpeta.
    while (current.fileIndex === null && current.children.size === 1) {
      const only = [...current.children.values()][0] as Mutable;
      if (only.fileIndex !== null) break;
      name = name ? `${name}/${only.name}` : only.name;
      current = only;
    }
    const children = [...current.children.values()]
      .map(freeze)
      .sort(
        (a, b) =>
          Number(a.fileIndex !== null) - Number(b.fileIndex !== null) ||
          a.name.localeCompare(b.name),
      );
    return { name, path: current.path, children, fileIndex: current.fileIndex };
  };
  return freeze(root).children;
}

// ---------------------------------------------------------------------------------------------
// Señales estáticas, commits y QA
// ---------------------------------------------------------------------------------------------

/** Recorta un texto a `max` caracteres con elipsis (el texto se pinta siempre como texto). */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
}

/** Celdas llenas (escala logarítmica) para el tamaño de un commit: 1 línea ya se ve. */
export function sizeCells(size: number, max: number, cells: number): number {
  if (size <= 0 || max <= 0) return 0;
  return Math.max(1, Math.round((Math.log10(size + 1) / Math.log10(max + 1)) * cells));
}

export interface CommitSlot<T> {
  readonly index: number;
  readonly commits: T[];
  readonly size: number;
}

/**
 * Reparte los commits en `slots` columnas a lo largo de la ventana [from, to] por fecha de autor
 * (fechas de git: orientativas). Sin ventana válida, una columna por commit en orden.
 */
export function commitSlots<T extends { authoredAt: string; additions: number; deletions: number }>(
  items: readonly T[],
  slots: number,
  from?: string | null,
  to?: string | null,
): CommitSlot<T>[] {
  const times = items.map((c) => Date.parse(c.authoredAt));
  const start = from ? Date.parse(from) : Math.min(...times);
  const end = to ? Date.parse(to) : Math.max(...times);
  const result: CommitSlot<T>[] = Array.from({ length: slots }, (_, index) => ({
    index,
    commits: [],
    size: 0,
  }));
  if (items.length === 0) return result;
  const span = end - start;
  items.forEach((commit, i) => {
    const t = times[i] ?? start;
    const index =
      !Number.isFinite(span) || span <= 0
        ? Math.min(slots - 1, i)
        : Math.min(slots - 1, Math.max(0, Math.floor(((t - start) / span) * (slots - 1))));
    const slot = result[index] as { commits: T[]; size: number };
    slot.commits.push(commit);
    slot.size += commit.additions + commit.deletions;
  });
  return result;
}

/** Desglose del puntaje QA para explicarlo paso a paso (misma fórmula que `qaBugScore`). */
export function qaMath(qa: QaPart) {
  const bySeverity = (['HIGH', 'MEDIUM', 'LOW'] as const).map((severity) => {
    const bugs = qa.bugs.filter((b) => b.severity === severity);
    return {
      severity,
      weight: QA_SEVERITY_WEIGHTS[severity],
      total: bugs.length,
      caught: bugs.filter((b) => b.caught).length,
    };
  });
  const falsePositives = qa.falsePositives.length;
  const rawPenalty = falsePositives * QA_FALSE_POSITIVE_PENALTY;
  const cap = qa.totalWeight * QA_FALSE_POSITIVE_MAX_RATIO;
  const score =
    qa.totalWeight === 0
      ? 0
      : Math.round((Math.max(0, qa.caughtWeight - qa.penalty) / qa.totalWeight) * 1000) / 10;
  return {
    bySeverity,
    falsePositives,
    rawPenalty,
    cap,
    capped: rawPenalty > cap,
    caughtWeight: qa.caughtWeight,
    totalWeight: qa.totalWeight,
    penalty: qa.penalty,
    score,
  };
}

/** Porcentaje entero de una fracción 0..1. */
export function pct(ratio: number): number {
  return Math.round(Math.min(1, Math.max(0, ratio)) * 100);
}

/**
 * Enlace al PR publicado: solo https://github.com/<owner>/<repo>/pull/<n>. La URL viene de la API,
 * pero un href con otro esquema (javascript:, data:) o dominio nunca debe pintarse.
 */
export function safePullRequestUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length !== 4 || parts[2] !== 'pull' || !/^\d+$/.test(parts[3] ?? '')) return null;
    return `https://github.com/${parts.map(encodeURIComponent).join('/')}`;
  } catch {
    return null;
  }
}
