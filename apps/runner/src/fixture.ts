import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  generatedChallengeSchema,
  generatedOrgRepoChallengeSchema,
  generatedQaChallengeSchema,
  HIREMIND_CONFIG_FILE,
  type GeneratedChallenge,
  type GeneratedOrgRepoChallenge,
  type GeneratedQaChallenge,
  type HiremindConfig,
  type RunnerVariant,
} from '@hiremind/shared';
import { checkReferenceWrites, parseConfigText } from './org-repo.js';
import { checkReplacements } from './variants.js';

/**
 * Retos de muestra (fixtures/sample-api, sample-fullstack y sample-qa) con la misma forma que genera
 * la IA. Sirven para validar el runner de punta a punta y como semilla determinista para el demo.
 */

async function listFiles(root: string, dir = root): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(root, full)));
    else if (entry.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out.sort();
}

async function readTree(root: string): Promise<{ path: string; content: string }[]> {
  const files = await listFiles(root);
  return Promise.all(
    files.map(async (p) => ({ path: p, content: await readFile(path.join(root, p), 'utf8') })),
  );
}

async function loadFixture(runnerHome: string, name: string): Promise<GeneratedChallenge> {
  const dir = path.join(runnerHome, 'fixtures', name);
  const meta: unknown = JSON.parse(await readFile(path.join(dir, 'challenge.json'), 'utf8'));
  return generatedChallengeSchema.parse({
    ...(meta as object),
    hiddenTests: await readTree(path.join(dir, 'hidden-tests')),
    referenceSolution: await readTree(path.join(dir, 'reference')),
  });
}

/** Reto API: tests ocultos vitest (`*.test.ts`) por HTTP. */
export function loadSampleChallenge(runnerHome: string): Promise<GeneratedChallenge> {
  return loadFixture(runnerHome, 'sample-api');
}

/** Reto FULLSTACK: tests ocultos Playwright (`*.spec.ts`) por UI y HTTP. */
export function loadSampleFullstackChallenge(runnerHome: string): Promise<GeneratedChallenge> {
  return loadFixture(runnerHome, 'sample-fullstack');
}

/**
 * Reto QA: app de referencia correcta, fallas sembradas (reemplazos exactos) y tests de
 * referencia vitest. Además del esquema, comprueba que cada `find` aparezca exactamente una vez
 * y que ninguna falla se solape con otra (la variante ALL_BUGS las aplica todas juntas).
 */
export async function loadSampleQaChallenge(runnerHome: string): Promise<GeneratedQaChallenge> {
  const dir = path.join(runnerHome, 'fixtures', 'sample-qa');
  const meta: unknown = JSON.parse(await readFile(path.join(dir, 'challenge.json'), 'utf8'));
  const bugs: unknown = JSON.parse(await readFile(path.join(dir, 'bugs.json'), 'utf8'));
  const challenge = generatedQaChallengeSchema.parse({
    ...(meta as object),
    bugs,
    referenceApp: await readTree(path.join(dir, 'reference')),
    referenceTests: await readTree(path.join(dir, 'reference-tests')),
  });
  for (const bug of challenge.bugs) checkReplacements(challenge.referenceApp, bug.replacements);
  checkReplacements(
    challenge.referenceApp,
    challenge.bugs.flatMap((b) => b.replacements),
  );
  return challenge;
}

/** Variantes de VALIDATE_QA para un reto QA: cada falla sola y, al final, todas juntas. */
export function qaVariants(challenge: GeneratedQaChallenge): RunnerVariant[] {
  return [
    ...challenge.bugs.map((b) => ({ key: b.key, replacements: b.replacements })),
    { key: 'ALL_BUGS', replacements: challenge.bugs.flatMap((b) => b.replacements) },
  ];
}

/** F4.6: fixtures de repos de empresa (uno por runtime) y su repo de ejemplo. */
export const ORG_REPO_FIXTURES = [
  'org-node-express',
  'org-python-fastapi',
  'org-java-javalin',
] as const;
export type OrgRepoFixtureName = (typeof ORG_REPO_FIXTURES)[number];

export interface OrgRepoFixture {
  challenge: GeneratedOrgRepoChallenge;
  /** examples/company-repos/<repo>: el snapshot (repo de la empresa tal cual). */
  repoDir: string;
  /** hiremind.yml del repo de ejemplo, ya validado. */
  config: HiremindConfig;
}

/**
 * Reto sobre un repo de empresa: tests ocultos vitest por HTTP (los mismos para cualquier runtime)
 * y la referencia como escrituras de archivos completos sobre el snapshot (validadas con las
 * mismas reglas que el runner).
 */
export async function loadOrgRepoFixture(
  runnerHome: string,
  name: OrgRepoFixtureName,
): Promise<OrgRepoFixture> {
  const dir = path.join(runnerHome, 'fixtures', name);
  const meta: unknown = JSON.parse(await readFile(path.join(dir, 'challenge.json'), 'utf8'));
  const repo = JSON.parse(await readFile(path.join(dir, 'repo.json'), 'utf8')) as {
    example: string;
  };
  if (!/^[a-z0-9-]+$/.test(repo.example)) throw new Error('fixture_repo_invalid');
  const challenge = generatedOrgRepoChallengeSchema.parse({
    ...(meta as object),
    hiddenTests: await readTree(path.join(dir, 'hidden-tests')),
    referenceSolution: await readTree(path.join(dir, 'reference')),
  });
  checkReferenceWrites(challenge.referenceSolution);
  const repoDir = path.resolve(runnerHome, '..', '..', 'examples', 'company-repos', repo.example);
  const config = parseConfigText(await readFile(path.join(repoDir, HIREMIND_CONFIG_FILE), 'utf8'));
  if (!config) throw new Error('fixture_config_invalid');
  return { challenge, repoDir, config };
}
