import { baseConfig } from '@hiremind/config/eslint';
import globals from 'globals';

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  { languageOptions: { globals: { ...globals.browser } } },
];
