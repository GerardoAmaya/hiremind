import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { generatedChallengeSchema, type GeneratedChallenge } from '@hiremind/shared';

/**
 * Retos de muestra (fixtures/sample-api y fixtures/sample-fullstack) con la misma forma que genera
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
