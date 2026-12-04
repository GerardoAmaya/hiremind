// ESLint de GRADE dentro del contenedor de señales (sin red, /app en solo lectura).
// Si el repo trae su propia config (eslint.config.*) y su propio eslint instalado, se usa esa
// (config `repo`); si no, o si falla al cargarla, la config fija de esta imagen (`default`).
// Escribe /out/eslint.json con totales y, como mucho, MAX_MESSAGES mensajes. Nunca imprime código.
import { access, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ESLint } from 'eslint';
import defaultConfig from './eslint.config.mjs';

const ROOT = '/app';
const OUT = '/out/eslint.json';
const MAX_MESSAGES = 200;
const REPO_CONFIGS = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs'];

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function repoEslint() {
  let found = false;
  for (const name of REPO_CONFIGS) if (await exists(path.join(ROOT, name))) found = true;
  if (!found) return null;
  // El eslint del propio candidato (su config importa sus plugins desde su node_modules).
  const entry = createRequire(path.join(ROOT, 'package.json')).resolve('eslint');
  const mod = await import(pathToFileURL(entry).href);
  const RepoESLint = mod.ESLint ?? mod.default?.ESLint;
  if (typeof RepoESLint !== 'function') throw new Error('repo eslint without ESLint class');
  return new RepoESLint({ cwd: ROOT, errorOnUnmatchedPattern: false });
}

async function lint() {
  try {
    const repo = await repoEslint();
    if (repo) return { config: 'repo', results: await repo.lintFiles(['.']) };
  } catch {
    console.error('repo eslint config could not be used; falling back to the default config');
  }
  const eslint = new ESLint({
    cwd: ROOT,
    overrideConfigFile: true,
    overrideConfig: defaultConfig,
    errorOnUnmatchedPattern: false,
  });
  return { config: 'default', results: await eslint.lintFiles(['.']) };
}

const { config, results } = await lint();
let errors = 0;
let warnings = 0;
const messages = [];
for (const file of results) {
  errors += file.errorCount;
  warnings += file.warningCount;
  for (const m of file.messages) {
    if (messages.length >= MAX_MESSAGES) break;
    messages.push({
      path: path.relative(ROOT, file.filePath).split(path.sep).join('/'),
      line: m.line ?? 1,
      ruleId: m.ruleId ?? null,
      severity: m.severity === 2 ? 'error' : 'warning',
      message: String(m.message ?? '').slice(0, 300),
    });
  }
}
await writeFile(OUT, JSON.stringify({ config, errors, warnings, files: results.length, messages }));
console.error(
  `eslint (${config}): ${errors} error(s), ${warnings} warning(s) in ${results.length} file(s)`,
);
