import { baseConfig } from '@hiremind/config/eslint';

// scripts/: herramientas de diagnóstico en JS plano (no se despliegan).
export default [
  { ignores: ['scripts/**'] },
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
];
