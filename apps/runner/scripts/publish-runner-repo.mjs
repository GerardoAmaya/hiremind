#!/usr/bin/env node
// Publica el runner en el repo privado de la organización de retos (por defecto
// hiremind-challenges/runner): workflow, CLI empaquetado, plantillas e imágenes Docker.
//
//   pnpm --filter @hiremind/runner build
//   GITHUB_TOKEN=<installation token> node apps/runner/scripts/publish-runner-repo.mjs
//
// El token es de instalación de la GitHub App con contents:write, workflows:write y
// administration:write (solo si el repo aún no existe). Variables opcionales: GITHUB_ORG,
// RUNNER_REPO. Idempotente: si nada cambió, no crea commit.
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createClient,
  ensureRepo,
  listFiles,
  requireName,
  requireToken,
  syncTree,
} from './lib/github-sync.mjs';

const HOME = fileURLToPath(new URL('..', import.meta.url));
const org = requireName(process.env.GITHUB_ORG ?? 'hiremind-challenges', 'GITHUB_ORG');
const repo = requireName(process.env.RUNNER_REPO ?? 'runner', 'RUNNER_REPO');

const cli = path.join(HOME, 'dist', 'cli.js');
try {
  await access(cli);
} catch {
  console.error('dist/cli.js not found: run `pnpm --filter @hiremind/runner build` first');
  process.exit(2);
}

const gh = createClient(requireToken());
const scratch = await mkdtemp(path.join(tmpdir(), 'hm-publish-'));
try {
  // Archivos generados: el repo publicado no es un monorepo.
  const pkg = path.join(scratch, 'package.json');
  await writeFile(
    pkg,
    `${JSON.stringify({ name: 'hiremind-runner', private: true, type: 'module' }, null, 2)}\n`,
  );
  const nvmrc = path.join(scratch, '.nvmrc');
  await writeFile(nvmrc, '22\n');

  const files = [
    { path: 'package.json', absPath: pkg },
    { path: '.nvmrc', absPath: nvmrc },
    { path: 'dist/cli.js', absPath: cli },
  ];
  const add = async (localDir, prefix) => {
    for (const p of await listFiles(path.join(HOME, localDir))) {
      files.push({ path: `${prefix}${p}`, absPath: path.join(HOME, localDir, p) });
    }
  };
  await add('runner-repo', '');
  await add('templates', 'templates/');
  // docker/app, docker/tests (vitest, API y QA), docker/playwright (FULLSTACK) y docker/signals
  // (GRADE: ESLint con su config por defecto fija y tsc de respaldo), docker/python y docker/java
  // (F4.6, runtimes de repos de empresa): el runner construye cada imagen bajo demanda con el hash
  // de su carpeta como tag.
  await add('docker', 'docker/');

  await ensureRepo(gh, org, repo, { description: 'HireMind hidden-tests runner (sandbox)' });
  await syncTree(gh, org, repo, files, 'chore: sync runner from monorepo');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
