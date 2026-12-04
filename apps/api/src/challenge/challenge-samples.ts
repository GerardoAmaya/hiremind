import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import {
  generatedAccountingCaseSchema,
  generatedAuditCaseSchema,
  generatedChallengeSchema,
  generatedHrCaseSchema,
  generatedProductCaseSchema,
  generatedQaChallengeSchema,
  seededBugSchema,
  type ChallengeTemplateKey,
  type GeneratedAccountingCase,
  type GeneratedAuditCase,
  type GeneratedChallenge,
  type GeneratedHrCase,
  type GeneratedProductCase,
  type GeneratedQaChallenge,
} from '@hiremind/shared';
import { z } from 'zod';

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
  // F4.5: muestra QA del runner (app de referencia + fallas + tests de referencia).
  QA: 'sample-qa',
  // F4.5: el caso PRODUCT no usa el runner; vive en apps/api/src/challenge/fixtures.
  PRODUCT: 'sample-product',
  // F4.5b: escenarios de contabilidad y auditoría y caso de RRHH (en src/challenge/fixtures).
  ACCOUNTING: 'sample-accounting',
  AUDIT: 'sample-audit',
  HR: 'sample-hr',
};

/** Nombre de la muestra; queda en Challenge.promptVersion como `fixture:<nombre>`. */
export function sampleName(template: ChallengeTemplateKey): string {
  return SAMPLE_DIRS[template];
}

// src/challenge (o dist/challenge) -> apps/runner/fixtures
const FIXTURES_ROOT = resolve(import.meta.dirname, '../../../runner/fixtures');

// src/challenge (o dist/challenge) -> src/challenge/fixtures (el JSON no se compila: se lee de src).
const PRODUCT_SAMPLE = resolve(
  import.meta.dirname,
  '../../src/challenge/fixtures/sample-product.json',
);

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

/** Muestra QA del runner (apps/runner/fixtures/sample-qa) con la forma que genera la IA. */
export async function loadSampleQaChallenge(): Promise<GeneratedQaChallenge> {
  const dir = join(FIXTURES_ROOT, SAMPLE_DIRS.QA);
  const meta: unknown = JSON.parse(await readFile(join(dir, 'challenge.json'), 'utf8'));
  const bugs: unknown = JSON.parse(await readFile(join(dir, 'bugs.json'), 'utf8'));
  return generatedQaChallengeSchema.parse({
    ...(meta as object),
    bugs: z.array(seededBugSchema).parse(bugs),
    referenceApp: await readTree(join(dir, 'reference')),
    referenceTests: await readTree(join(dir, 'reference-tests')),
  });
}

/** Caso PRODUCT de muestra (cadena de cafeterías con pre-pedidos móviles), en español. */
export async function loadSampleProductCase(): Promise<GeneratedProductCase> {
  const raw: unknown = JSON.parse(await readFile(PRODUCT_SAMPLE, 'utf8'));
  return generatedProductCaseSchema.parse(raw);
}

// src/challenge (o dist/challenge) -> src/challenge/fixtures (F4.5b).
const ROLE_FIXTURES = resolve(import.meta.dirname, '../../src/challenge/fixtures');

async function readRoleFixture(name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(ROLE_FIXTURES, `${name}.json`), 'utf8'));
}

/** Escenario de contabilidad de muestra (distribuidora ficticia, conciliación de octubre). */
export async function loadSampleAccountingCase(): Promise<GeneratedAccountingCase> {
  return generatedAccountingCaseSchema.parse(await readRoleFixture(SAMPLE_DIRS.ACCOUNTING));
}

/** Escenario de auditoría P2P de muestra (agroindustria ficticia, tercer trimestre). */
export async function loadSampleAuditCase(): Promise<GeneratedAuditCase> {
  return generatedAuditCaseSchema.parse(await readRoleFixture(SAMPLE_DIRS.AUDIT));
}

/** Caso de RRHH de muestra (supervisión de un centro de llamadas ficticio). */
export async function loadSampleHrCase(): Promise<GeneratedHrCase> {
  return generatedHrCaseSchema.parse(await readRoleFixture(SAMPLE_DIRS.HR));
}
