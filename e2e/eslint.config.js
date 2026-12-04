import { baseConfig } from '@hiremind/config/eslint';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['playwright-report/**', 'test-results/**', 'reports/**'] },
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // Scripts .mjs que Node ejecuta directo (preparar la base, runner simulado): reglas de JS sin
  // información de tipos, porque no forman parte del proyecto de TypeScript.
  { files: ['**/*.mjs'], ...tseslint.configs.disableTypeChecked },
];
