import type { ChallengeTemplateKey, TestCaseResult } from '@hiremind/shared';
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
}

export const API_STRATEGY: TemplateStrategy = {
  key: 'API',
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
};

export const FULLSTACK_STRATEGY: TemplateStrategy = {
  key: 'FULLSTACK',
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
};

const STRATEGIES: Readonly<Record<ChallengeTemplateKey, TemplateStrategy>> = {
  API: API_STRATEGY,
  FULLSTACK: FULLSTACK_STRATEGY,
};

export function strategyFor(template: ChallengeTemplateKey): TemplateStrategy {
  return STRATEGIES[template];
}
