import {
  GENERATED_BUNDLE_MAX_BYTES,
  GENERATED_FILE_MAX_BYTES,
  HIDDEN_TEST_NAME_PATTERN,
  type ChallengeTemplateKey,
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

/**
 * Reglas que cambian por plantilla (ver apps/runner/src/strategy.ts y apps/runner/docs/fullstack.md):
 * API corre vitest con fetch global contra CHALLENGE_BASE_URL; FULLSTACK corre Playwright con
 * `baseURL` ya configurado, así que sus tests solo usan rutas relativas.
 */
export interface TemplateRules {
  /** Nombre del archivo (el runner acepta el prefijo `hidden-tests/` y lo quita). */
  testFile: RegExp;
  testFileHint: string;
  allowedImports: ReadonlySet<string>;
  importsHint: string;
  referenceFile: RegExp;
  referenceHint: string;
  checkFile: (code: string, where: string, errors: string[]) => void;
  checkContract?: (challenge: GeneratedChallenge, errors: string[]) => void;
}

// Llamadas a it()/test() con nombre literal ('...' o "..." o `...` sin interpolación).
const TEST_CALL_WITH_NAME = /(?<![.\w$])(?:it|test)\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
// Toda llamada a it()/test(), con o sin nombre literal (para detectar nombres dinámicos).
const TEST_CALL = /(?<![.\w$])(?:it|test)\s*\(/g;
const IMPORT_FROM = /\bimport\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"]+)['"]/g;
const EXPORT_FROM = /\bexport\s+[\w*{}\s,$]*\s+from\s+['"]([^'"]+)['"]/g;
const ENV_ACCESS = /\bprocess\s*\.\s*env\s*(\.\s*([A-Za-z_$][\w$]*)|\[)/g;
// Cualquier URL absoluta (http, https, ws, file...) o protocol-relative ('//host').
const ABSOLUTE_URL = /\b[a-z][a-z0-9+.-]*:\/\/|['"`]\/\//i;

function checkApiFile(code: string, where: string, errors: string[]): void {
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
  if (ABSOLUTE_URL.test(code)) errors.push(`${where}: must not hardcode URLs`);
  if (/\b(?:it|test|describe)\s*\.\s*(?:only|skip|todo|each|concurrent)\b/.test(code)) {
    errors.push(`${where}: .only/.skip/.todo/.each are not allowed`);
  }
}

function checkFullstackFile(code: string, where: string, errors: string[]): void {
  if (/\bprocess\s*\./.test(code)) {
    errors.push(`${where}: process.env is not allowed (the config already sets baseURL)`);
  }
  if (ABSOLUTE_URL.test(code)) {
    errors.push(`${where}: use relative paths only (page.goto('/'), request.get('/api/...'))`);
  }
  if (/\.\s*(?:check|uncheck)\s*\(/.test(code)) {
    errors.push(`${where}: use click() + expect(...).toBeChecked() instead of check()/uncheck()`);
  }
  if (/\bwaitForTimeout\s*\(/.test(code)) {
    errors.push(`${where}: waitForTimeout is not allowed, use web-first assertions`);
  }
  if (
    /\btest\s*\.\s*(?:describe|only|skip|fixme|fail|slow|use|setTimeout|beforeAll|afterAll|beforeEach|afterEach)\b/.test(
      code,
    )
  ) {
    errors.push(`${where}: test.describe/.only/.skip/.fixme/.use and hooks are not allowed`);
  }
  if (/^\s*(?:it|describe)\s*\(/m.test(code)) {
    errors.push(`${where}: use top-level test() from @playwright/test, not it()/describe()`);
  }
  // Cada test() en el nivel superior: al inicio de la línea, sin sangría (nada de anidar).
  for (const match of code.matchAll(TEST_CALL)) {
    const index = match.index;
    if (index > 0 && code[index - 1] !== '\n') {
      errors.push(`${where}: every test() must be declared at the top level of the file`);
      break;
    }
  }
}

/** Rutas de la API de FULLSTACK: la plantilla monta las rutas bajo /api. */
function checkFullstackContract(challenge: GeneratedChallenge, errors: string[]): void {
  for (const endpoint of challenge.contract) {
    if (!endpoint.path.startsWith('/api/')) {
      errors.push(`contract ${endpoint.method} ${endpoint.path} must live under /api/`);
    }
  }
}

/** Plantillas de código con tests ocultos y solución de referencia (F4). */
export type CodeTemplateKey = Extract<ChallengeTemplateKey, 'API' | 'FULLSTACK'>;

export function isCodeTemplate(template: ChallengeTemplateKey): template is CodeTemplateKey {
  return template === 'API' || template === 'FULLSTACK';
}

export const TEMPLATE_RULES: Readonly<Record<CodeTemplateKey, TemplateRules>> = {
  API: {
    testFile: /^(?:hidden-tests\/)?[a-z0-9][a-z0-9_-]{0,60}\.test\.ts$/,
    testFileHint: 'hu-1.test.ts (flat, lowercase, vitest)',
    allowedImports: new Set(['vitest', 'node:assert', 'node:assert/strict']),
    importsHint: 'only vitest and node:assert',
    referenceFile: /^src\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:ts|json)$/,
    referenceHint: 'a .ts or .json file under src/',
    checkFile: checkApiFile,
  },
  FULLSTACK: {
    testFile: /^(?:hidden-tests\/)?[a-z0-9][a-z0-9_-]{0,60}\.spec\.ts$/,
    testFileHint: 'hu-1.spec.ts (flat, lowercase, Playwright)',
    allowedImports: new Set(['@playwright/test']),
    importsHint: 'only @playwright/test',
    referenceFile:
      /^src\/(?:server|web)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:ts|tsx|css|html|json)$/,
    referenceHint: 'a .ts, .tsx, .css, .html or .json file under src/server/ or src/web/',
    checkFile: checkFullstackFile,
    checkContract: checkFullstackContract,
  },
};

function unescapeName(raw: string): string {
  return raw.replace(/\\(.)/g, '$1');
}

/** Extrae los nombres de los `it()`/`test()` de un archivo de tests (solo nombres literales). */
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

function checkHiddenTestFile(file: GeneratedFile, rules: TemplateRules, errors: string[]): void {
  const where = `hidden test ${file.path}`;
  if (!rules.testFile.test(file.path)) {
    errors.push(`${where}: file name must look like ${rules.testFileHint}`);
  }
  const code = file.content;
  for (const regex of [IMPORT_FROM, EXPORT_FROM]) {
    for (const match of code.matchAll(regex)) {
      const specifier = match[1] ?? '';
      if (!rules.allowedImports.has(specifier)) {
        errors.push(`${where}: forbidden import "${specifier}" (${rules.importsHint})`);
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
  rules.checkFile(code, where, errors);
  const literal = extractTestNames(code).length;
  const calls = [...code.matchAll(TEST_CALL)].length;
  if (calls !== literal) errors.push(`${where}: every test name must be a plain string literal`);
  for (const name of extractTestNames(code)) {
    if (name.includes('${')) errors.push(`${where}: test name "${name}" uses interpolation`);
    else if (!HIDDEN_TEST_NAME_PATTERN.test(name)) {
      errors.push(`${where}: test name "${name}" must start with [HU-n][AC-m]`);
    }
  }
}

/** HUs y contrato: claves HU-1..HU-3 en orden, criterios únicos y contrato sin rutas repetidas. */
export function checkSpec(
  spec: Pick<GeneratedChallenge, 'stories' | 'contract'>,
  errors: string[],
  options: { difficulty: boolean } = { difficulty: true },
): Map<string, Set<string>> {
  const criteria = new Map<string, Set<string>>();
  spec.stories.forEach((story, index) => {
    const expectedKey = `HU-${String(index + 1)}`;
    if (story.key !== expectedKey)
      errors.push(`story ${String(index + 1)} must have key ${expectedKey}`);
    if (options.difficulty && story.difficulty !== DIFFICULTIES[index]) {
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
  for (const endpoint of spec.contract) {
    const id = `${endpoint.method} ${endpoint.path}`;
    if (endpoints.has(id)) errors.push(`contract repeats ${id}`);
    endpoints.add(id);
    for (const key of endpoint.storyKeys) {
      if (!criteria.has(key)) errors.push(`contract ${id} references missing story ${key}`);
    }
  }
  return criteria;
}

/**
 * Tests ocultos (o de referencia en QA): archivo por archivo con las reglas de la plantilla, sin
 * nombres duplicados y con al menos un test por criterio de cada HU.
 */
export function checkHiddenTests(
  files: readonly GeneratedFile[],
  rules: TemplateRules,
  criteria: ReadonlyMap<string, ReadonlySet<string>>,
  errors: string[],
  label = 'hidden test',
): void {
  const testPaths = new Set<string>();
  for (const file of files) {
    // El runner quita el prefijo hidden-tests/: dos rutas que terminan igual chocarían.
    const flat = file.path.replace(/^hidden-tests\//, '');
    if (testPaths.has(flat)) errors.push(`${label} ${file.path} is duplicated`);
    testPaths.add(flat);
    checkHiddenTestFile(file, rules, errors);
  }
  const names = hiddenTestNames(files);
  const seen = new Set<string>();
  const covered = new Set<string>();
  for (const test of names) {
    if (seen.has(test.name)) errors.push(`${label} name "${test.name}" is duplicated`);
    seen.add(test.name);
    if (criteria.get(test.storyKey)?.has(test.criterionKey) !== true) {
      errors.push(
        `${label} "${test.name}" points to missing ${test.storyKey}/${test.criterionKey}`,
      );
    }
    covered.add(`${test.storyKey}/${test.criterionKey}`);
  }
  for (const [storyKey, keys] of criteria) {
    for (const criterionKey of keys) {
      if (!covered.has(`${storyKey}/${criterionKey}`)) {
        errors.push(`${storyKey}/${criterionKey} has no ${label}`);
      }
    }
  }
  if (names.length > HIDDEN_TESTS_MAX) {
    errors.push(`too many ${label}s (${String(names.length)} > ${String(HIDDEN_TESTS_MAX)})`);
  }
}

/** Archivos que se superponen a la plantilla: ruta permitida y sin duplicados. */
export function checkReferenceFiles(
  files: readonly GeneratedFile[],
  rules: TemplateRules,
  errors: string[],
): void {
  const refPaths = new Set<string>();
  for (const file of files) {
    if (!rules.referenceFile.test(file.path)) {
      errors.push(`reference file ${file.path} must be ${rules.referenceHint}`);
    }
    if (refPaths.has(file.path)) errors.push(`reference file ${file.path} is duplicated`);
    refPaths.add(file.path);
  }
}

/** Tamaños en bytes (el esquema cuenta caracteres): por archivo y por paquete. */
export function checkSizes(
  groups: readonly (readonly [label: string, files: readonly GeneratedFile[]])[],
  errors: string[],
): void {
  for (const [, files] of groups) {
    for (const file of files) {
      if (byteLength(file.content) > GENERATED_FILE_MAX_BYTES) {
        errors.push(`${file.path} is too large`);
      }
    }
  }
  for (const [label, files] of groups) {
    const total = byteLength(JSON.stringify({ v: 1, files }));
    if (total > GENERATED_BUNDLE_MAX_BYTES) errors.push(`${label} bundle is too large`);
  }
}

/**
 * Verificaciones semánticas de un reto generado, después de Zod: convenciones de nombres,
 * cobertura de cada criterio, rutas seguras, imports permitidos y tamaños, según la plantilla
 * (vitest para API, Playwright para FULLSTACK). Devuelve la lista de errores (vacía si es
 * válido); el texto vuelve a la IA como contexto para regenerar.
 */
export function validateGeneratedChallenge(
  challenge: GeneratedChallenge,
  template: CodeTemplateKey,
): string[] {
  const rules = TEMPLATE_RULES[template];
  const errors: string[] = [];
  const criteria = checkSpec(challenge, errors);
  rules.checkContract?.(challenge, errors);
  checkHiddenTests(challenge.hiddenTests, rules, criteria, errors);
  // Solución de referencia: solo bajo src/ (las carpetas que la plantilla espera), sin duplicados.
  checkReferenceFiles(challenge.referenceSolution, rules, errors);
  checkSizes(
    [
      ['hidden tests', challenge.hiddenTests],
      ['reference solution', challenge.referenceSolution],
    ],
    errors,
  );
  return errors;
}
