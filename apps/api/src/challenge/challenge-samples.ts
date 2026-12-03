import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import {
  generatedChallengeSchema,
  type ChallengeTemplateKey,
  type GeneratedChallenge,
} from '@hiremind/shared';

/**
 * Retos de muestra del runner (apps/runner/fixtures/sample-api y sample-fullstack), ya validados
 * de punta a punta con Docker. Solo para desarrollo: la imagen de producción no los incluye y
 * CHALLENGE_GEN_SOURCE=fixture está prohibido en producción (apiEnvSchema).
 *
 * Nombres fijos por plantilla: nunca se arma una ruta con datos del usuario.
 */
const SAMPLE_DIRS: Readonly<Record<ChallengeTemplateKey, string>> = {
  API: 'sample-api',
  FULLSTACK: 'sample-fullstack',
};

/** Nombre de la muestra; queda en Challenge.promptVersion como `fixture:<nombre>`. */
export function sampleName(template: ChallengeTemplateKey): string {
  return SAMPLE_DIRS[template];
}

// src/challenge (o dist/challenge) -> apps/runner/fixtures
const FIXTURES_ROOT = resolve(import.meta.dirname, '../../../runner/fixtures');

async function listFiles(root: string, dir = root): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(root, full)));
    else if (entry.isFile()) out.push(relative(root, full).split(sep).join('/'));
  }
  return out.sort();
}

async function readTree(root: string): Promise<{ path: string; content: string }[]> {
  const files = await listFiles(root);
  return Promise.all(
    files.map(async (p) => ({ path: p, content: await readFile(join(root, p), 'utf8') })),
  );
}

/** Carga la muestra de la plantilla con la misma forma (y el mismo esquema) que genera la IA. */
export async function loadSampleChallenge(
  template: ChallengeTemplateKey,
): Promise<GeneratedChallenge> {
  const dir = join(FIXTURES_ROOT, SAMPLE_DIRS[template]);
  const meta: unknown = JSON.parse(await readFile(join(dir, 'challenge.json'), 'utf8'));
  return generatedChallengeSchema.parse({
    ...(meta as object),
    hiddenTests: await readTree(join(dir, 'hidden-tests')),
    referenceSolution: await readTree(join(dir, 'reference')),
  });
}
