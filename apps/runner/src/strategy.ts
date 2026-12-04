import type {
  ChallengeTemplateKey,
  RunnerPurpose,
  RunnerRequest,
  TestCaseResult,
} from '@hiremind/shared';
import { parsePlaywrightReport, playwrightToTestCases } from './playwright-report.js';
import type { Redactor } from './redact.js';
import { parseVitestReport, toTestCases } from './report.js';

/**
 * Lo que cambia entre plantillas. El resto de la corrida (workspace, descifrado, npm ci con red,
 * red interna, arranque en solo lectura, health check, límites, limpieza, redacción y callback)
 * es común y vive en run.ts. Una plantilla nueva (o los repos propios de empresa de F4.6) es
 * una estrategia más.
 */
export interface TemplateStrategy {
  key: ChallengeTemplateKey;
  /** Propósitos que la plantilla sabe correr; cualquier otro termina en `internal`. */
  purposes: readonly RunnerPurpose[];
  /** Paso de compilación tras instalar, sin red (`--network none`). Fallo -> start_failed. */
  build: readonly string[] | null;
  tests: {
    /** Repositorio local de la imagen; el tag es el hash de `docker/<contextDir>`. */
    imageRepository: string;
    contextDir: string;
    /** Usuario sin privilegios del contenedor de tests. */
    user: string;
    /** Dónde la imagen espera los tests ocultos (solo lectura) y dónde escribe el reporte. */
    testsMount: string;
    outMount: string;
    /** Nombre del reporte dentro de `outMount`. */
    reportFile: string;
    /** Flags extra del contenedor de tests (p. ej. memoria compartida para Chromium). */
    extraFlags: readonly string[];
    /** Tope de procesos/hilos del contenedor de tests. */
    pidsLimit: number;
    /** Comando tras la imagen; vacío = el CMD/ENTRYPOINT de la imagen. */
    command: readonly string[];
    timeoutMs: number;
  };
  /** Reporte crudo -> resultados del contrato. Lanza TestsUnreadableError si no sirve. */
  parseReport: (raw: string, redact: Redactor) => TestCaseResult[];
  /**
   * Variantes de la app (solo QA, purpose VALIDATE_QA): cada una arranca en un contenedor nuevo
   * y corre los mismos tests ocultos, con topes reducidos para que todas quepan en
   * RUNNER_MAX_SECONDS. null = la plantilla no acepta variantes.
   */
  variants: {
    healthTimeoutMs: number;
    testsTimeoutMs: number;
  } | null;
  /**
   * Qué hace GRADE (F5): `static-signals` = tests ocultos contra la app del repo + señales
   * estáticas (tsc, ESLint, tests propios, secretos, npm audit, commits). `candidate-tests` (QA) =
   * los tests DEL CANDIDATO contra la app de referencia y sus variantes, más secretos y commits.
   */
  grade: 'static-signals' | 'candidate-tests';
}

/** Propósitos de las plantillas de código de F4 (API y FULLSTACK). */
const CODE_PURPOSES: readonly RunnerPurpose[] = [
  'VALIDATE_REFERENCE',
  'VALIDATE_TEMPLATE',
  'GRADE',
];

export const API_STRATEGY: TemplateStrategy = {
  key: 'API',
  purposes: CODE_PURPOSES,
  build: null,
  tests: {
    imageRepository: 'hiremind-runner-tests',
    contextDir: 'tests',
    user: '1000:1000',
    testsMount: '/runner/tests',
    outMount: '/out',
    reportFile: 'results.json',
    extraFlags: [],
    pidsLimit: 256,
    command: [],
    timeoutMs: 4 * 60_000,
  },
  parseReport: (raw, redact) => toTestCases(parseVitestReport(raw), redact),
  variants: null,
  grade: 'static-signals',
};

export const FULLSTACK_STRATEGY: TemplateStrategy = {
  key: 'FULLSTACK',
  purposes: CODE_PURPOSES,
  build: ['npm', 'run', 'build'],
  tests: {
    imageRepository: 'hiremind-runner-playwright',
    contextDir: 'playwright',
    // pwuser de la imagen oficial de Playwright.
    user: '1001:1001',
    testsMount: '/runner/tests',
    outMount: '/results',
    reportFile: 'report.json',
    // Chromium usa /dev/shm; los 64 MB por defecto lo hacen fallar con páginas reales.
    extraFlags: ['--shm-size', '256m'],
    // Chromium abre muchos hilos y cada uno cuenta para el límite.
    pidsLimit: 512,
    command: [],
    // globalTimeout de playwright.config.ts es 8 min; aquí se corta antes por RUNNER_MAX_SECONDS.
    timeoutMs: 6 * 60_000,
  },
  parseReport: (raw, redact) => playwrightToTestCases(parsePlaywrightReport(raw), redact),
  variants: null,
  grade: 'static-signals',
};

/**
 * QA: la misma app Fastify y los mismos tests ocultos vitest por HTTP que API, más variantes con
 * fallas sembradas (ver docs/qa.md). La referencia tiene 2 min para sus tests (no 4) para dejar
 * tiempo a las variantes dentro de RUNNER_MAX_SECONDS.
 *
 * GRADE de QA (F5, ver docs/qa.md): el workspace de la app es el paquete de referencia de la API
 * (`referenceAppUrl`), nunca el repo; lo que se monta en el contenedor de tests son los tests del
 * candidato (`tests/**` de su repo, copiados con las comprobaciones de rutas) y corren con el
 * vitest fijo de la imagen, contra la referencia y contra cada variante de una sola falla.
 */
export const QA_STRATEGY: TemplateStrategy = {
  ...API_STRATEGY,
  key: 'QA',
  purposes: ['VALIDATE_QA', 'GRADE'],
  tests: { ...API_STRATEGY.tests, timeoutMs: 2 * 60_000 },
  grade: 'candidate-tests',
  variants: {
    // La app de referencia ya arrancó con el mismo node_modules: una variante tarda 1-3 s.
    healthTimeoutMs: 20_000,
    // testTimeout de la imagen es 15 s por test: alcanza para fallas que cuelgan unas pocas peticiones.
    testsTimeoutMs: 60_000,
  },
};

/**
 * F4.6 · Repo propio de la empresa (`orgRepo` en la petición). Mismos tests ocultos vitest por
 * HTTP y mismo reporte que API (el arnés sirve para cualquier runtime); lo que cambia (imagen del
 * runtime, install/start/port/health de hiremind.yml, snapshot por tarball) vive en org-run.ts.
 * Sin build aparte (si hace falta, va en `install`) y sin variantes.
 */
export const ORG_REPO_STRATEGY: TemplateStrategy = {
  ...API_STRATEGY,
  purposes: CODE_PURPOSES,
  build: null,
  variants: null,
  grade: 'static-signals',
};

/**
 * PRODUCT y HR son entregables en la plataforma (DELIVERABLE) y ACCOUNTING/AUDIT son casos (CASE)
 * validados por código en la API: nunca llegan al runner.
 */
const STRATEGIES: Readonly<Record<ChallengeTemplateKey, TemplateStrategy | null>> = {
  API: API_STRATEGY,
  FULLSTACK: FULLSTACK_STRATEGY,
  QA: QA_STRATEGY,
  PRODUCT: null,
  ACCOUNTING: null,
  AUDIT: null,
  HR: null,
};

export function strategyFor(template: ChallengeTemplateKey): TemplateStrategy | null {
  return STRATEGIES[template];
}

/** ¿La petición es sobre el repo propio de una empresa (F4.6)? Decide la ruta en run.ts. */
export function isOrgRepoRequest(req: Pick<RunnerRequest, 'orgRepo'>): boolean {
  return req.orgRepo !== undefined;
}

/** Estrategia de una petición: la de repos de empresa si trae `orgRepo`, si no la de su plantilla. */
export function strategyForRequest(
  req: Pick<RunnerRequest, 'orgRepo' | 'template'>,
): TemplateStrategy | null {
  return isOrgRepoRequest(req) ? ORG_REPO_STRATEGY : strategyFor(req.template);
}
