import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // La integración con Docker va aparte (pnpm test:docker).
    exclude: ['src/**/*.docker.test.ts'],
  },
});
