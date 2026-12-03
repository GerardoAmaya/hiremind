import {
  GENERATED_BUNDLE_MAX_BYTES,
  GENERATED_FILE_MAX_BYTES,
  HIDDEN_TEST_NAME_PATTERN,
  type GeneratedChallenge,
  type GeneratedFile,
} from '@hiremind/shared';

/** Nombre de un test oculto ya mapeado a su HU y criterio. */
export interface HiddenTestName {
  storyKey: string;
  criterionKey: string;
  name: string;
}

/** Máximo de tests ocultos (el runner devuelve hasta 200 resultados). */
export const HIDDEN_TESTS_MAX = 120;
const DIFFICULTIES = ['EASY', 'MEDIUM', 'OPEN'] as const;
const ALLOWED_IMPORTS = new Set(['vitest', 'node:assert', 'node:assert/strict']);
const HIDDEN_TEST_FILE = /^[a-z0-9][a-z0-9_-]{0,60}\.test\.ts$/;
const REFERENCE_FILE = /^src\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:ts|json)$/;

// Llamadas a it()/test() con nombre literal ('...' o "..." o `...` sin interpolación).
const TEST_CALL_WITH_NAME = /(?<![.\w$])(?:it|test)\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
// Toda llamada a it()/test(), con o sin nombre literal (para detectar nombres dinámicos).
const TEST_CALL = /(?<![.\w$])(?:it|test)\s*\(/g;
const IMPORT_FROM = /\bimport\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"]+)['"]/g;
const EXPORT_FROM = /\bexport\s+[\w*{}\s,$]*\s+from\s+['"]([^'"]+)['"]/g;
const ENV_ACCESS = /\bprocess\s*\.\s*env\s*(\.\s*([A-Za-z_$][\w$]*)|\[)/g;

function unescapeName(raw: string): string {
  return raw.replace(/\\(.)/g, '$1');
}

/** Extrae los nombres de los `it()` de un archivo de tests (solo nombres literales). */
export function extractTestNames(content: string): string[] {
  return [...content.matchAll(TEST_CALL_WITH_NAME)].map((m) => unescapeName(m[2] ?? ''));
}

/** Nombres de todos los tests ocultos, mapeados a HU y criterio (los que cumplen la convención). */
export function hiddenTestNames(files: readonly GeneratedFile[]): HiddenTestName[] {
  const names: HiddenTestName[] = [];
  for (const file of files) {
    for (const name of extractTestNames(file.content)) {
      const match = HIDDEN_TEST_NAME_PATTERN.exec(name);
      if (match === null) continue;
      names.push({ storyKey: `HU-${match[1] ?? ''}`, criterionKey: `AC-${match[2] ?? ''}`, name });
    }
  }
  return names;
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function checkHiddenTestFile(file: GeneratedFile, errors: string[]): void {
  const where = `hidden test ${file.path}`;
  if (!HIDDEN_TEST_FILE.test(file.path)) {
    errors.push(`${where}: file name must look like hu-1.test.ts (flat, lowercase)`);
  }
  const code = file.content;
  for (const regex of [IMPORT_FROM, EXPORT_FROM]) {
    for (const match of code.matchAll(regex)) {
      const specifier = match[1] ?? '';
      if (!ALLOWED_IMPORTS.has(specifier)) {
        errors.push(`${where}: forbidden import "${specifier}" (only vitest and node:assert)`);
      }
    }
  }
  if (/\brequire\s*\(/.test(code)) errors.push(`${where}: require() is not allowed`);
  if (/\bimport\s*\(/.test(code)) errors.push(`${where}: dynamic import() is not allowed`);
  if (/\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(/.test(code)) {
    errors.push(`${where}: eval/Function is not allowed`);
  }
  if (/\b(?:child_process|node:fs|node:net|node:http|process\.exit|globalThis\s*\[)/.test(code)) {
    errors.push(`${where}: uses a forbidden API`);
  }
  let usesBaseUrl = false;
  for (const match of code.matchAll(ENV_ACCESS)) {
    if (match[1] === '[') {
      errors.push(`${where}: computed process.env access is not allowed`);
    } else if (match[2] === 'CHALLENGE_BASE_URL') {
      usesBaseUrl = true;
    } else {
      errors.push(`${where}: only process.env.CHALLENGE_BASE_URL may be read`);
    }
  }
  if (!usesBaseUrl)
    errors.push(`${where}: must read the base URL from process.env.CHALLENGE_BASE_URL`);
  if (!/\bfetch\s*\(/.test(code)) errors.push(`${where}: must call the API with the global fetch`);
  if (/https?:\/\//.test(code)) errors.push(`${where}: must not hardcode URLs`);
  if (/\b(?:it|test|describe)\s*\.\s*(?:only|skip|todo|each|concurrent)\b/.test(code)) {
    errors.push(`${where}: .only/.skip/.todo/.each are not allowed`);
  }
  const literal = extractTestNames(code).length;
  const calls = [...code.matchAll(TEST_CALL)].length;
  if (calls !== literal) errors.push(`${where}: every it() name must be a plain string literal`);
  for (const name of extractTestNames(code)) {
    if (name.includes('${')) errors.push(`${where}: test name "${name}" uses interpolation`);
    else if (!HIDDEN_TEST_NAME_PATTERN.test(name)) {
      errors.push(`${where}: test name "${name}" must start with [HU-n][AC-m]`);
    }
  }
}

/**
 * Verificaciones semánticas de un reto generado, después de Zod: convenciones de nombres,
 * cobertura de cada criterio, rutas seguras, imports permitidos y tamaños. Devuelve la lista de
 * errores (vacía si es válido); el texto vuelve a la IA como contexto para regenerar.
 */
export function validateGeneratedChallenge(challenge: GeneratedChallenge): string[] {
  const errors: string[] = [];

  // Historias: HU-1..HU-3 en orden, dificultad escalonada y criterios únicos.
  const criteria = new Map<string, Set<string>>();
  challenge.stories.forEach((story, index) => {
    const expectedKey = `HU-${String(index + 1)}`;
    if (story.key !== expectedKey)
      errors.push(`story ${String(index + 1)} must have key ${expectedKey}`);
    if (story.difficulty !== DIFFICULTIES[index]) {
      errors.push(`${story.key} must have difficulty ${DIFFICULTIES[index] ?? 'OPEN'}`);
    }
    const keys = new Set<string>();
    for (const criterion of story.criteria) {
      if (keys.has(criterion.key)) errors.push(`${story.key} repeats criterion ${criterion.key}`);
      keys.add(criterion.key);
    }
    criteria.set(story.key, keys);
  });

  // Contrato: cada endpoint apunta a historias existentes y no se repite.
  const endpoints = new Set<string>();
  for (const endpoint of challenge.contract) {
    const id = `${endpoint.method} ${endpoint.path}`;
    if (endpoints.has(id)) errors.push(`contract repeats ${id}`);
    endpoints.add(id);
    for (const key of endpoint.storyKeys) {
      if (!criteria.has(key)) errors.push(`contract ${id} references missing story ${key}`);
    }
  }

  // Tests ocultos: archivo por archivo, y luego cobertura.
  const testPaths = new Set<string>();
  for (const file of challenge.hiddenTests) {
    if (testPaths.has(file.path)) errors.push(`hidden test ${file.path} is duplicated`);
    testPaths.add(file.path);
    checkHiddenTestFile(file, errors);
  }
  const names = hiddenTestNames(challenge.hiddenTests);
  const seen = new Set<string>();
  const covered = new Set<string>();
  for (const test of names) {
    if (seen.has(test.name)) errors.push(`hidden test name "${test.name}" is duplicated`);
    seen.add(test.name);
    if (criteria.get(test.storyKey)?.has(test.criterionKey) !== true) {
      errors.push(
        `hidden test "${test.name}" points to missing ${test.storyKey}/${test.criterionKey}`,
      );
    }
    covered.add(`${test.storyKey}/${test.criterionKey}`);
  }
  for (const [storyKey, keys] of criteria) {
    for (const criterionKey of keys) {
      if (!covered.has(`${storyKey}/${criterionKey}`)) {
        errors.push(`${storyKey}/${criterionKey} has no hidden test`);
      }
    }
  }
  if (names.length > HIDDEN_TESTS_MAX) {
    errors.push(`too many hidden tests (${String(names.length)} > ${String(HIDDEN_TESTS_MAX)})`);
  }

  // Solución de referencia: solo bajo src/, sin duplicados.
  const refPaths = new Set<string>();
  for (const file of challenge.referenceSolution) {
    if (!REFERENCE_FILE.test(file.path)) {
      errors.push(`reference file ${file.path} must be a .ts or .json file under src/`);
    }
    if (refPaths.has(file.path)) errors.push(`reference file ${file.path} is duplicated`);
    refPaths.add(file.path);
  }

  // Tamaños en bytes (el esquema cuenta caracteres).
  for (const file of [...challenge.hiddenTests, ...challenge.referenceSolution]) {
    if (byteLength(file.content) > GENERATED_FILE_MAX_BYTES)
      errors.push(`${file.path} is too large`);
  }
  for (const [label, files] of [
    ['hidden tests', challenge.hiddenTests],
    ['reference solution', challenge.referenceSolution],
  ] as const) {
    const total = byteLength(JSON.stringify({ v: 1, files }));
    if (total > GENERATED_BUNDLE_MAX_BYTES) errors.push(`${label} bundle is too large`);
  }

  return errors;
}
