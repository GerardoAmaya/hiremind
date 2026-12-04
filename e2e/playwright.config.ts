import { defineConfig, devices } from '@playwright/test';
import { API_ENV, PORTS, REPO_ROOT, URLS, VOICE_ENV, WEB_ENV } from './support/env.js';

/**
 * E2E y batería de seguridad contra el stack real compilado (web con `next start`, api y voice
 * desde dist). Requiere `pnpm build` antes (la web compilada con API_URL apuntando a la API E2E;
 * ver el script raíz `pnpm e2e`). Los servicios de datos (PostgreSQL, Mailpit, S3) vienen de
 * docker compose en local y de service containers en el CI.
 */
const CI = Boolean(process.env.CI);
// Depuración local: E2E_REUSE=1 usa un stack ya levantado con el mismo entorno (support/env.ts).
// Por defecto se arranca uno limpio: los rate limits viven en memoria y la base se recrea.
const REUSE = !CI && process.env.E2E_REUSE === '1';

export default defineConfig({
  testDir: '.',
  outputDir: 'test-results',
  // Las journeys comparten un stack con estado (rate limits por IP en memoria): en serie es
  // determinista y sigue siendo rápido.
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalTeardown: './support/global-teardown.ts',
  reporter: [
    [CI ? 'github' : 'list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['./reporter/owasp-reporter.ts', { outputDir: 'reports' }],
  ],
  use: {
    baseURL: URLS.web,
    locale: 'es-ES',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'e2e',
      testDir: './tests',
      use: { ...devices['Desktop Chrome'], locale: 'es-ES' },
    },
    {
      name: 'security',
      testDir: './security',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      // Recrea la base E2E y arranca la API compilada.
      command: 'node e2e/support/prepare-db.mjs && node apps/api/dist/main.js',
      cwd: REPO_ROOT,
      env: API_ENV,
      url: `${URLS.api}/health`,
      timeout: 120_000,
      reuseExistingServer: REUSE,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: 'node apps/voice/dist/main.js',
      cwd: REPO_ROOT,
      env: VOICE_ENV,
      url: `http://localhost:${String(PORTS.voice)}/health`,
      timeout: 60_000,
      reuseExistingServer: REUSE,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: `pnpm --filter @hiremind/web exec next start --port ${String(PORTS.web)}`,
      cwd: REPO_ROOT,
      env: WEB_ENV,
      url: URLS.web,
      timeout: 120_000,
      reuseExistingServer: REUSE,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
