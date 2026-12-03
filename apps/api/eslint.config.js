import { baseConfig } from '@hiremind/config/eslint';

export default [
  // Código generado por Prisma: no se edita ni se revisa a mano.
  { ignores: ['src/generated/**'] },
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
];
