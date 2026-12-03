// Configuración base de ESLint compartida por todo el monorepo.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * @param {{ tsconfigRootDir: string }} options
 */
export function baseConfig({ tsconfigRootDir }) {
  return tseslint.config(
    { ignores: ['dist/**', 'coverage/**', '.next/**', '.turbo/**', '*.config.*'] },
    js.configs.recommended,
    ...tseslint.configs.strictTypeChecked,
    {
      languageOptions: {
        globals: { ...globals.node },
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        // `any` solo con justificación explícita en un comentario de eslint-disable.
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
        '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
        // Nest y otras librerías tipan sus opciones como clases; pasar objetos literales es lo idiomático.
        '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
        'no-console': ['error', { allow: ['warn', 'error'] }],
      },
    },
    prettier,
  );
}
