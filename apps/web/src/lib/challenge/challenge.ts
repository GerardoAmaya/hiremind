import type {
  CandidateChallenge,
  CandidateChallengeSummary,
  ChallengeDetail,
  ChallengeTemplateKey,
  ChallengeType,
  ChallengeStatus,
  InterviewStatus,
  RunnerPurpose,
  UserStory,
} from '@hiremind/shared';

/** Ruta del reto dentro del área del candidato. */
export const CHALLENGE_PATH = '/i/challenge';

/** Mientras se genera o valida, el panel del reclutador consulta cada 3 s. */
export const RECRUITER_POLL_MS = 3_000;
/** Durante el reto, la línea de pushes del candidato se refresca cada 10 s. */
export const CANDIDATE_POLL_MS = 10_000;

export type ValidationRun = ChallengeDetail['validation'][number];
export type PushEvent = CandidateChallenge['pushes'][number];
export type StepStatus = 'pending' | 'running' | 'ok' | 'fail';

export function isGenerating(status: ChallengeStatus): boolean {
  return status === 'GENERATING' || status === 'VALIDATING';
}

export function difficultyLevel(difficulty: UserStory['difficulty']): 1 | 2 | 3 {
  return difficulty === 'EASY' ? 1 : difficulty === 'MEDIUM' ? 2 : 3;
}

export function validationRun(
  detail: Pick<ChallengeDetail, 'validation'>,
  purpose: RunnerPurpose,
): ValidationRun | null {
  return detail.validation.find((run) => run.purpose === purpose) ?? null;
}

function runStatus(run: ValidationRun | null, active: boolean): StepStatus {
  if (!run) return active ? 'running' : 'pending';
  if (run.outcome === 'pending') return 'running';
  if (run.outcome === 'error' || run.ok === false) return 'fail';
  return 'ok';
}

/**
 * Los tres pasos de la generación: HUs y tests -> corrida contra la referencia -> corrida contra la
 * plantilla vacía. Se deducen del estado del reto y de las corridas que trae la respuesta.
 */
export function generationSteps(
  detail: Pick<ChallengeDetail, 'status' | 'validation'>,
): readonly [StepStatus, StepStatus, StepStatus] {
  const reference = validationRun(detail, 'VALIDATE_REFERENCE');
  const template = validationRun(detail, 'VALIDATE_TEMPLATE');
  if (detail.status === 'GENERATING') return ['running', 'pending', 'pending'];
  if (detail.status === 'VALIDATING') {
    const ref = runStatus(reference, true);
    return ['ok', ref, runStatus(template, ref === 'ok')];
  }
  if (detail.status === 'FAILED') {
    // Sin corridas: falló la generación misma (respuesta inválida de la IA, cuota...).
    if (!reference && !template) return ['fail', 'pending', 'pending'];
    return ['ok', runStatus(reference, false), runStatus(template, false)];
  }
  return ['ok', runStatus(reference, false), runStatus(template, false)];
}

/**
 * Lo que se muestra de la validación en la terminal: una sola línea (la de la solución de
 * referencia). La corrida contra la plantilla vacía se sigue haciendo y sigue contando, pero no
 * tiene línea propia: su estado se suma aquí. Falla si cualquiera de las dos falla y solo queda
 * en "ok" cuando pasaron las dos.
 */
export function visibleValidationStep(
  detail: Pick<ChallengeDetail, 'status' | 'validation'>,
): StepStatus {
  const [, reference, template] = generationSteps(detail);
  if (reference === 'fail' || template === 'fail') return 'fail';
  if (reference === 'ok' && template === 'ok') return 'ok';
  if (reference === 'running' || template === 'running') return 'running';
  // Referencia lista y plantilla aún en cola: para quien mira, la validación sigue en curso.
  return reference === 'ok' ? 'running' : 'pending';
}

export interface CriterionTests {
  readonly criterionKey: string;
  readonly names: readonly string[];
}
export interface StoryTests {
  readonly storyKey: string;
  readonly title: string | null;
  readonly criteria: readonly CriterionTests[];
}

const keyNumber = (key: string) => Number(/\d+/.exec(key)?.[0] ?? 0);

/** Nombres de tests ocultos agrupados por HU y criterio, en orden numérico (AC-2 antes de AC-10). */
export function groupHiddenTests(
  names: ChallengeDetail['hiddenTestNames'],
  stories: readonly Pick<UserStory, 'key' | 'title'>[],
): StoryTests[] {
  const byStory = new Map<string, Map<string, string[]>>();
  for (const test of names) {
    const criteria = byStory.get(test.storyKey) ?? new Map<string, string[]>();
    const list = criteria.get(test.criterionKey) ?? [];
    list.push(test.name);
    criteria.set(test.criterionKey, list);
    byStory.set(test.storyKey, criteria);
  }
  return [...byStory.entries()]
    .sort(([a], [b]) => keyNumber(a) - keyNumber(b))
    .map(([storyKey, criteria]) => ({
      storyKey,
      title: stories.find((s) => s.key === storyKey)?.title ?? null,
      criteria: [...criteria.entries()]
        .sort(([a], [b]) => keyNumber(a) - keyNumber(b))
        .map(([criterionKey, list]) => ({ criterionKey, names: list })),
    }));
}

/** Últimas líneas no vacías de un log (la terminal no necesita los 8000 caracteres). */
export function tailLines(log: string, max = 30): string {
  return log
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .slice(-max)
    .join('\n');
}

/** Segundos que faltan hasta `deadline` (nunca negativos). null si no hay fecha. */
export function secondsUntil(deadline: string | null, nowMs: number): number | null {
  if (!deadline) return null;
  const at = Date.parse(deadline);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - nowMs) / 1000));
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/**
 * Solo se enlaza un repo de github.com por https. La URL viene de la API, pero un enlace con otro
 * esquema (javascript:, data:) nunca debe llegar a un href.
 */
export function safeGithubRepoUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length !== 2) return null;
    return `https://github.com/${parts.map(encodeURIComponent).join('/')}`;
  } catch {
    return null;
  }
}

/** Página donde GitHub muestra la invitación pendiente al repo. */
export function invitationUrl(repoUrl: string): string {
  return `${repoUrl}/invitations`;
}

/** Nombre del test sin el prefijo `[HU-n][AC-m]` (la agrupación ya lo muestra). */
export function displayTestName(name: string): string {
  return name.replace(/^\[HU-\d\]\[AC-\d{1,2}\]\s*/, '') || name;
}

/** Pushes del más reciente al más antiguo. */
export function sortPushes(pushes: readonly PushEvent[]): PushEvent[] {
  return [...pushes].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
}

/**
 * Estado del paso "reto" en el inicio del candidato, según el estado de la entrevista y del reto.
 * El reto se empieza en su propia página, así que con el reto READY (publicado y conductual
 * terminada) el inicio ya debe ofrecer el botón: sin eso el candidato no tiene cómo llegar.
 */
export type ChallengeStep = 'locked' | 'open' | 'done';

export function challengeStepOf(
  status: InterviewStatus,
  challengeStatus?: CandidateChallengeSummary['status'] | null,
): ChallengeStep {
  switch (status) {
    case 'CHALLENGE':
      return 'open';
    case 'GRADING':
    case 'DEFENSE':
    case 'EVALUATING':
    case 'COMPLETED':
      return 'done';
    case 'BEHAVIORAL':
      return challengeStatus === 'READY' ? 'open' : 'locked';
    default:
      return 'locked';
  }
}

// ---------- F4.5 · plantillas QA y PRODUCT ----------

/** Ruta del entregable (retos DELIVERABLE: product owner). */
export const DELIVERABLE_PATH = '/i/deliverable';

/** Ruta del reto CASE (F4.5b: contabilidad y auditoría, prueba en Excel). */
export const CASE_PATH = '/i/case';

/**
 * A dónde lleva el paso "reto" del inicio del candidato. CASE (o plantilla ACCOUNTING/AUDIT) va al
 * reto en Excel; DELIVERABLE (o plantilla PRODUCT/HR) al editor de entregables; todo lo demás,
 * incluido QA y la falta de datos, al reto de código de F4.
 */
export function challengePathFor(
  hint:
    | { challengeType?: ChallengeType | undefined; template?: ChallengeTemplateKey | undefined }
    | null
    | undefined,
): string {
  if (
    hint?.challengeType === 'CASE' ||
    hint?.template === 'ACCOUNTING' ||
    hint?.template === 'AUDIT'
  ) {
    return CASE_PATH;
  }
  if (
    hint?.challengeType === 'DELIVERABLE' ||
    hint?.template === 'PRODUCT' ||
    hint?.template === 'HR'
  ) {
    return DELIVERABLE_PATH;
  }
  return CHALLENGE_PATH;
}

/** Pasos de generación de un reto QA: HUs, app y fallas -> corrida VALIDATE_QA (todas las variantes). */
export function qaGenerationSteps(
  detail: Pick<ChallengeDetail, 'status' | 'validation'>,
): readonly [StepStatus, StepStatus] {
  const run = validationRun(detail, 'VALIDATE_QA');
  switch (detail.status) {
    case 'GENERATING':
      return ['running', 'pending'];
    case 'VALIDATING':
      return ['ok', runStatus(run, true)];
    case 'FAILED':
      return run ? ['ok', runStatus(run, false)] : ['fail', 'pending'];
    default:
      return ['ok', runStatus(run, false)];
  }
}

/** Caso PRODUCT: solo generación y revisión semántica, sin runner. */
export function productGenerationSteps(
  detail: Pick<ChallengeDetail, 'status'>,
): readonly [StepStatus, StepStatus] {
  switch (detail.status) {
    case 'GENERATING':
      return ['running', 'pending'];
    case 'VALIDATING':
      return ['ok', 'running'];
    case 'FAILED':
      return ['fail', 'pending'];
    default:
      return ['ok', 'ok'];
  }
}

export type BugDetection = 'detected' | 'missed' | 'pending';

/** ¿Los tests de referencia detectan la falla? null = la validación aún no lo comprobó. */
export function bugDetection(detected: boolean | null): BugDetection {
  return detected === null ? 'pending' : detected ? 'detected' : 'missed';
}

export function severityLevel(severity: 'LOW' | 'MEDIUM' | 'HIGH'): 1 | 2 | 3 {
  return severity === 'LOW' ? 1 : severity === 'MEDIUM' ? 2 : 3;
}

/** Fallas ordenadas por número (BUG-2 antes de BUG-10). */
export function sortBugs<T extends { key: string }>(bugs: readonly T[]): T[] {
  return [...bugs].sort((a, b) => keyNumber(a.key) - keyNumber(b.key));
}

<<<<<<< HEAD
/** Una línea de la salida del runner ya interpretada para mostrarla. */
export interface RunnerLogLine {
  readonly kind: 'ok' | 'fail' | 'info' | 'output';
  readonly text: string;
  readonly meta?: string;
}

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max) : '';

/**
 * Vuelve legible la salida del runner. La app del reto escribe un JSON por línea (pino): cada
 * petición de los tests ocultos sale como "incoming request" + "request completed". Se juntan por
 * `reqId` en una sola línea "POST /api/leads" con su código y tiempo. Lo que no sea JSON se deja
 * tal cual. Un 4xx no es un error: muchas veces es justo lo que el test esperaba; solo un 5xx se
 * marca como fallo.
 */
export function readableRunnerLog(log: string, max = 40): RunnerLogLine[] {
  const pending = new Map<string, string>();
  const lines: RunnerLogLine[] = [];
  for (const raw of log.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    let entry: Record<string, unknown> | null = null;
    if (line.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(line);
        if (typeof parsed === 'object' && parsed !== null)
          entry = parsed as Record<string, unknown>;
      } catch {
        entry = null;
      }
    }
    if (entry === null) {
      lines.push({ kind: 'output', text: line });
      continue;
    }
    const reqId = text(entry.reqId, 40);
    const req = entry.req as Record<string, unknown> | undefined;
    const res = entry.res as Record<string, unknown> | undefined;
    if (req && typeof req === 'object' && text(req.method, 10) !== '') {
      pending.set(reqId, `${text(req.method, 10)} ${text(req.url, 120)}`);
      continue;
    }
    if (res && typeof res === 'object' && typeof res.statusCode === 'number') {
      const status = res.statusCode;
      const ms = typeof entry.responseTime === 'number' ? entry.responseTime : null;
      lines.push({
        kind: status >= 500 ? 'fail' : status >= 400 ? 'info' : 'ok',
        text: pending.get(reqId) ?? text(entry.msg, 160),
        meta:
          ms === null
            ? String(status)
            : `${String(status)} · ${ms < 10 ? ms.toFixed(1) : String(Math.round(ms))} ms`,
      });
      pending.delete(reqId);
      continue;
    }
    const level = typeof entry.level === 'number' ? entry.level : 30;
    const message = text(entry.msg, 200);
    if (message !== '') lines.push({ kind: level >= 50 ? 'fail' : 'info', text: message });
  }
  // Peticiones que no llegaron a responder (la app se cayó o el log se cortó).
  for (const request of pending.values()) lines.push({ kind: 'info', text: request });
  return lines.slice(-max);
=======
/** Plantillas cuyo reto pasa por el runner después de generarse (dos fases). */
export function hasValidationPhase(template: string): boolean {
  return template === 'API' || template === 'FULLSTACK' || template === 'QA';
}

/** Duración habitual de cada fase (segundos): solo para estimar el avance en pantalla. */
const TYPICAL_GENERATE_SECONDS = 120;
const TYPICAL_VALIDATE_SECONDS = 180;

/**
 * Avance estimado (0..99) de una generación en curso. La fase da el tramo (generar: primera mitad;
 * validar: segunda) y el tiempo transcurrido lo recorre de forma asintótica: avanza rápido al
 * inicio, se frena si la fase se alarga y nunca llega al final por sí solo.
 */
export function estimatedProgress(input: {
  template: string;
  validating: boolean;
  elapsedSeconds: number;
}): number {
  const twoPhases = hasValidationPhase(input.template);
  const [from, to] = !twoPhases ? [0, 95] : input.validating ? [45, 95] : [0, 45];
  const typical = input.validating ? TYPICAL_VALIDATE_SECONDS : TYPICAL_GENERATE_SECONDS;
  const within = 1 - Math.exp(-Math.max(0, input.elapsedSeconds) / typical);
  return Math.min(99, Math.round(from + (to - from) * within));
}

/** Tiempo transcurrido como m:ss. */
export function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(safe / 60))}:${String(safe % 60).padStart(2, '0')}`;
>>>>>>> origin/main
}
