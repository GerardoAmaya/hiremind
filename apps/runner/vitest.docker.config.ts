import { defineConfig } from 'vitest/config';

// Integración completa con Docker (instala, arranca y corre los tests ocultos del fixture).
export default defineConfig({
  test: {
    include: ['src/**/*.docker.test.ts'],
    testTimeout: 10 * 60_000,
    hookTimeout: 10 * 60_000,
    fileParallelism: false,
  },
});
