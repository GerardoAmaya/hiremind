import { baseConfig } from '@hiremind/config/eslint';

// templates/ y fixtures/ son repos independientes (Node puro, su propio tsconfig) y no siguen
// la configuración del monorepo; scripts/, docker/ y runner-repo/ son JS plano o YAML.
export default [
  { ignores: ['templates/**', 'fixtures/**', 'runner-repo/**', 'scripts/**', 'docker/**'] },
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
];
