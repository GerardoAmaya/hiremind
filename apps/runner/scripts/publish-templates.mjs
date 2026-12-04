#!/usr/bin/env node
// Publica las plantillas de reto como repos plantilla de la organización (por defecto
// hiremind-challenges/template-api, template-fullstack y template-qa). La GitHub App crea el
// repo de cada candidato desde aquí.
//
//   GITHUB_TOKEN=<installation token> node apps/runner/scripts/publish-templates.mjs
//
// El token necesita contents:write y administration:write (crear el repo y marcarlo como
// plantilla). Variable opcional: GITHUB_ORG. Idempotente.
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

// Clave de plantilla (Job.template, en minúsculas) -> carpeta en templates/.
const TEMPLATES = [
  { key: 'api', repo: 'template-api', description: 'HireMind challenge · API' },
  { key: 'fullstack', repo: 'template-fullstack', description: 'HireMind challenge · Fullstack' },
  { key: 'qa', repo: 'template-qa', description: 'HireMind challenge · QA' },
];

const gh = createClient(requireToken());
for (const t of TEMPLATES) {
  const dir = path.join(HOME, 'templates', t.key);
  const files = (await listFiles(dir)).map((p) => ({ path: p, absPath: path.join(dir, p) }));
  await ensureRepo(gh, org, t.repo, { description: t.description, is_template: true });
  await syncTree(gh, org, t.repo, files, 'chore: sync template from monorepo');
  // Se reafirma en cada corrida (idempotente) por si alguien lo desmarcó a mano.
  await gh('PATCH', `/repos/${org}/${t.repo}`, { is_template: true, private: true });
}
