import { baseConfig } from '@hiremind/config/eslint';

export default [
  // Código generado por Prisma: no se edita ni se revisa a mano.
  // scripts/: utilidades de operador en JS plano (fuera del tsconfig), como en apps/voice.
  { ignores: ['src/generated/**', 'scripts/**'] },
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
];
