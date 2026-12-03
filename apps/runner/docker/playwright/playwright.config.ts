import { defineConfig, devices } from '@playwright/test';

/**
 * Config del runner para los tests ocultos FULLSTACK.
 * - Los tests se montan en solo lectura en /runner/tests (HIDDEN_TESTS_DIR para cambiarlo).
 * - El informe JSON va a /results/report.json (PW_JSON_OUTPUT para cambiarlo); el reporter
 *   `line` deja un log legible en stdout para la cola de logs.
 * - Todo lo que Playwright escribe (outputDir, caché de transpilación) va a /tmp (tmpfs).
 */
const baseURL = process.env.CHALLENGE_BASE_URL;
if (!baseURL) {
  throw new Error('CHALLENGE_BASE_URL is required');
}

export default defineConfig({
  testDir: process.env.HIDDEN_TESTS_DIR ?? '/runner/tests',
  testMatch: '**/*.spec.ts',
  outputDir: '/tmp/pw-output',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  // Corta la corrida completa antes del tope del runner (RUNNER_MAX_SECONDS = 600).
  globalTimeout: 8 * 60_000,
  reporter: [
    ['line'],
    ['json', { outputFile: process.env.PW_JSON_OUTPUT ?? '/results/report.json' }],
  ],
  use: {
    baseURL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    // Un fallo por elemento ausente debe tardar segundos, no los 30 s del test.
    actionTimeout: 5_000,
    navigationTimeout: 10_000,
    serviceWorkers: 'block',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
