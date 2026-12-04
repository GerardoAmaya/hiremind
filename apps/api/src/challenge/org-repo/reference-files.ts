import {
  HIDDEN_TEST_NAME_PATTERN,
  orgRepoFilePathSchema,
  type GeneratedOrgRepoChallenge,
  type OrgRepoFileWrite,
} from '@hiremind/shared';
import { isExcludedFromContext } from './repo-context.js';

/**
 * Reglas de la solución de referencia sobre el snapshot del repo de la empresa (además del esquema
 * Zod, que ya exige rutas relativas sin `..` y fuera de `.git/`, `.github/` y hiremind.yml):
 * - sin rutas repetidas (sin distinguir mayúsculas: macOS/Windows);
 * - nunca dentro de carpetas generadas o de terceros (node_modules, vendor, dist...) ni lockfiles;
 * - un archivo no puede reemplazar un directorio del snapshot ni colgar de un archivo existente.
 * Devuelve la lista de problemas (vacía = válida), con texto fijo para regenerar.
 */
export function validateReferenceWrites(
  writes: readonly OrgRepoFileWrite[],
  snapshotPaths: readonly string[],
): string[] {
  const errors: string[] = [];
  const files = new Set(snapshotPaths);
  const dirs = new Set<string>();
  for (const p of snapshotPaths) {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
  }
  const seen = new Set<string>();
  for (const write of writes) {
    const path = write.path;
    if (!orgRepoFilePathSchema.safeParse(path).success) {
      errors.push(`referenceSolution path "${path.slice(0, 160)}" is not allowed`);
      continue;
    }
    const key = path.toLowerCase();
    if (seen.has(key)) errors.push(`referenceSolution writes "${path}" more than once`);
    seen.add(key);
    if (isExcludedFromContext(path)) {
      errors.push(
        `referenceSolution must not write "${path}" (generated, vendored or lock files are off limits)`,
      );
    }
    if (dirs.has(path)) errors.push(`referenceSolution "${path}" would replace a directory`);
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      const parent = parts.slice(0, i).join('/');
      if (files.has(parent)) {
        errors.push(`referenceSolution "${path}" is nested under the existing file "${parent}"`);
        break;
      }
    }
  }
  return errors;
}

/**
 * Mínimos que el esquema de nivel 1 (org-repo-story-tests) no puede exigir por sí solo, porque con
 * veredicto `untestable` esas listas van vacías: con `testable` tiene que haber contrato, tests y
 * referencia. En el reto de la IA (F4.6 original) el esquema ya los exige y esto nunca falla.
 */
export function ownStoryTestsErrors(generated: GeneratedOrgRepoChallenge): string[] {
  const errors: string[] = [];
  if (generated.contract.length === 0) errors.push('contract must list at least one endpoint');
  if (generated.hiddenTests.length === 0) errors.push('hiddenTests must have at least one file');
  if (generated.referenceSolution.length === 0) {
    errors.push('referenceSolution must have at least one file');
  }
  return errors;
}

/** Tests ocultos de un reto sobre repo propio: misma convención que la plantilla API. */
const TEST_FILE = /^[a-z0-9-]{1,60}\.test\.ts$/;
const FORBIDDEN_TEST_CODE: readonly [RegExp, string][] = [
  [/\brequire\s*\(/, 'require()'],
  [/\bimport\s*\(/, 'dynamic import()'],
  [/\beval\s*\(|new\s+Function\s*\(/, 'eval'],
  [/\bchild_process\b|\bnode:fs\b|['"]fs['"]/, 'file system or process access'],
  [/https?:\/\//, 'hard-coded URL'],
];
const ALLOWED_IMPORT = /^(?:vitest|node:assert|node:assert\/strict)$/;
const IT_NAME = /\b(?:it|test)\s*\(\s*(['"])((?:\\.|(?!\1).)*)\1/g;

/**
 * Reglas semánticas del reto sobre repo propio (las mismas ideas que la plantilla API): tests
 * vitest de caja negra por HTTP con CHALLENGE_BASE_URL, imports en lista blanca, cada criterio
 * con al menos un test y cada test mapeado a una HU y criterio que existen.
 */
export function validateOrgRepoChallenge(generated: GeneratedOrgRepoChallenge): string[] {
  const errors: string[] = [];
  const criteria = new Set<string>();
  generated.stories.forEach((story, i) => {
    if (story.key !== `HU-${String(i + 1)}`)
      errors.push(`story ${String(i + 1)} must be HU-${String(i + 1)}`);
    for (const c of story.criteria) criteria.add(`${story.key}/${c.key}`);
  });
  const covered = new Set<string>();
  const testPaths = new Set<string>();
  for (const file of generated.hiddenTests) {
    if (!TEST_FILE.test(file.path))
      errors.push(`hidden test "${file.path}" must be named like hu-1.test.ts`);
    if (testPaths.has(file.path)) errors.push(`hidden test "${file.path}" is repeated`);
    testPaths.add(file.path);
    for (const [pattern, label] of FORBIDDEN_TEST_CODE) {
      if (pattern.test(file.content)) errors.push(`hidden test "${file.path}" uses ${label}`);
    }
    for (const m of file.content.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      if (!ALLOWED_IMPORT.test(m[1] ?? '')) {
        errors.push(`hidden test "${file.path}" imports "${(m[1] ?? '').slice(0, 60)}"`);
      }
    }
    if (!file.content.includes('process.env.CHALLENGE_BASE_URL')) {
      errors.push(`hidden test "${file.path}" must read the base URL from CHALLENGE_BASE_URL`);
    }
    if (/process\.env\.(?!CHALLENGE_BASE_URL\b)/.test(file.content)) {
      errors.push(`hidden test "${file.path}" reads another environment variable`);
    }
    for (const m of file.content.matchAll(IT_NAME)) {
      const name = m[2] ?? '';
      const match = HIDDEN_TEST_NAME_PATTERN.exec(name);
      if (match === null) {
        errors.push(`test "${name.slice(0, 80)}" must start with [HU-n][AC-m]`);
        continue;
      }
      const key = `HU-${match[1] ?? ''}/AC-${match[2] ?? ''}`;
      if (!criteria.has(key))
        errors.push(`test "${name.slice(0, 80)}" points to an unknown criterion`);
      covered.add(key);
    }
  }
  for (const key of criteria) {
    if (!covered.has(key)) errors.push(`criterion ${key} has no hidden test`);
  }
  for (const endpoint of generated.contract) {
    for (const story of endpoint.storyKeys) {
      if (!generated.stories.some((s) => s.key === story)) {
        errors.push(`contract ${endpoint.method} ${endpoint.path} points to unknown ${story}`);
      }
    }
  }
  return errors;
}
