import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import {
  HIREMIND_CONFIG_FILE,
  HIREMIND_CONFIG_MAX_BYTES,
  hiremindConfigSchema,
  ORG_REPO_REFERENCE_MAX_FILES,
  orgRepoFileWriteSchema,
  type GeneratedFile,
  type HiremindConfig,
  type OrgRepoRuntime,
  type RunnerOrgRepo,
  type RunnerRequest,
  type StaticSignals,
} from '@hiremind/shared';
import { parse as parseYaml } from 'yaml';
import { UnsafePathError } from './fs-safe.js';

/**
 * F4.6 · Reglas puras de una corrida `org_repo` (repo propio de la empresa): qué peticiones se
 * aceptan, la relectura de hiremind.yml (defensa en profundidad), qué escrituras de la referencia
 * se permiten y qué señales estáticas aplican a cada runtime.
 */

export class OrgRepoPlanError extends Error {}

export interface OrgRepoPlan {
  orgRepo: RunnerOrgRepo;
  /** La config de la petición: la ÚNICA que se usa para instalar, arrancar y comprobar. */
  config: HiremindConfig;
  runtime: OrgRepoRuntime;
  grading: boolean;
}

const ORG_REPO_PURPOSES: readonly RunnerRequest['purpose'][] = [
  'VALIDATE_REFERENCE',
  'VALIDATE_TEMPLATE',
  'GRADE',
];

/**
 * Valida que una petición `org_repo` tenga sentido antes de tocar la red o Docker:
 * - solo plantilla API (F4.6 no tiene fullstack ni QA sobre repos de empresa);
 * - VALIDATE_* con paquete (referencia o vacío sobre el snapshot) y GRADE con el repo;
 * - runtime de la petición = runtime de su hiremind.yml validado;
 * - sin variantes ni app de referencia; `baseSha` solo en GRADE.
 */
export function checkOrgRepoPlan(req: RunnerRequest): OrgRepoPlan {
  const orgRepo = req.orgRepo;
  if (!orgRepo) throw new OrgRepoPlanError('org_repo_missing');
  if (req.template !== 'API') throw new OrgRepoPlanError(`org_repo_template: ${req.template}`);
  if (!ORG_REPO_PURPOSES.includes(req.purpose)) {
    throw new OrgRepoPlanError(`purpose_not_supported: ${req.purpose} for org_repo`);
  }
  if (orgRepo.runtime !== orgRepo.config.runtime) {
    throw new OrgRepoPlanError('org_repo_runtime_mismatch');
  }
  const grading = req.purpose === 'GRADE';
  if (grading && req.workspace.kind !== 'repo') throw new OrgRepoPlanError('grade_needs_repo');
  if (!grading && req.workspace.kind !== 'bundle') {
    throw new OrgRepoPlanError('validate_needs_bundle');
  }
  if (req.variants !== undefined) throw new OrgRepoPlanError('variants_only_for_qa');
  if (req.referenceAppUrl !== undefined) {
    throw new OrgRepoPlanError('reference_app_only_for_qa_grade');
  }
  if (req.baseSha !== undefined && !grading) throw new OrgRepoPlanError('base_sha_only_for_grade');
  return { orgRepo, config: orgRepo.config, runtime: orgRepo.runtime, grading };
}

// ---------------------------------------------------------------------------------------------
// hiremind.yml del workspace
// ---------------------------------------------------------------------------------------------

export type ConfigCheck =
  | { status: 'match' }
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'mismatch'; fields: (keyof HiremindConfig)[] };

const CONFIG_KEYS: readonly (keyof HiremindConfig)[] = [
  'version',
  'runtime',
  'install',
  'start',
  'port',
  'health',
  'workdir',
  'stories',
  'hidden_tests',
  'test',
];

/**
 * Campos que difieren entre dos configs válidas (comparación exacta, campo a campo; `stories` en
 * línea es una lista y se compara por su JSON).
 */
export function diffConfig(a: HiremindConfig, b: HiremindConfig): (keyof HiremindConfig)[] {
  return CONFIG_KEYS.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/** Interpreta el texto de hiremind.yml (YAML sin alias ni claves repetidas) con el esquema. */
export function parseConfigText(text: string): HiremindConfig | null {
  let doc: unknown;
  try {
    doc = parseYaml(text, { maxAliasCount: 0, uniqueKeys: true, prettyErrors: false });
  } catch {
    return null;
  }
  const parsed = hiremindConfigSchema.safeParse(doc);
  return parsed.success ? parsed.data : null;
}

/**
 * Relee hiremind.yml del workspace y lo compara con la config validada de la petición. El
 * resultado es solo evidencia (log/señal): la corrida SIEMPRE usa la config de la petición, así
 * un candidato que edita install/start/port/health/runtime no cambia nada.
 */
export async function checkRepoConfig(
  workspace: string,
  expected: HiremindConfig,
): Promise<ConfigCheck> {
  const file = path.join(workspace, HIREMIND_CONFIG_FILE);
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile()) return { status: 'missing' };
  if (info.size > HIREMIND_CONFIG_MAX_BYTES) return { status: 'invalid' };
  const handle = await open(file, 'r');
  let text: string;
  try {
    const buf = Buffer.alloc(HIREMIND_CONFIG_MAX_BYTES + 1);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    if (bytesRead > HIREMIND_CONFIG_MAX_BYTES) return { status: 'invalid' };
    text = buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
  const actual = parseConfigText(text);
  if (!actual) return { status: 'invalid' };
  const fields = diffConfig(expected, actual);
  return fields.length === 0 ? { status: 'match' } : { status: 'mismatch', fields };
}

/** Línea del log para la relectura (solo nombres de campos, nunca valores del repo). */
export function describeConfigCheck(check: ConfigCheck): string {
  switch (check.status) {
    case 'match':
      return 'hiremind.yml: matches the validated config';
    case 'missing':
      return 'hiremind.yml: missing in the workspace; using the validated config from the request';
    case 'invalid':
      return 'hiremind.yml: invalid in the workspace; using the validated config from the request';
    case 'mismatch':
      return `hiremind.yml: differs from the validated config (${check.fields.join(', ')}); using the validated config from the request`;
  }
}

// ---------------------------------------------------------------------------------------------
// Escrituras de la referencia sobre el snapshot
// ---------------------------------------------------------------------------------------------

/**
 * Valida el paquete (referencia o vacío) que se escribe sobre el snapshot: cada ruta con
 * orgRepoFilePathSchema (nunca .git/, .github/ ni hiremind.yml) y como mucho
 * ORG_REPO_REFERENCE_MAX_FILES archivos. La escritura en sí la hace writeFilesInside (raíz real,
 * sin seguir symlinks). Lanza UnsafePathError.
 */
export function checkReferenceWrites(
  files: readonly GeneratedFile[],
): { path: string; content: string }[] {
  if (files.length > ORG_REPO_REFERENCE_MAX_FILES) throw new UnsafePathError();
  return files.map((f) => {
    const parsed = orgRepoFileWriteSchema.safeParse(f);
    if (!parsed.success) throw new UnsafePathError();
    return parsed.data;
  });
}

// ---------------------------------------------------------------------------------------------
// Señales estáticas por runtime
// ---------------------------------------------------------------------------------------------

export type SignalName = keyof StaticSignals;
export type Applicability = 'run' | 'not_applicable';

/**
 * Qué señal corre en cada runtime. tsc, ESLint, tests propios con cobertura y npm audit son
 * herramientas de Node: en Python y Java quedan `skipped` (no aplica), nunca `error`. Secretos y
 * commits no dependen del lenguaje.
 */
export const SIGNALS_BY_RUNTIME: Readonly<
  Record<OrgRepoRuntime, Record<SignalName, Applicability>>
> = {
  node22: {
    typescript: 'run',
    eslint: 'run',
    candidateTests: 'run',
    npmAudit: 'run',
    secrets: 'run',
    commits: 'run',
  },
  'python3.12': {
    typescript: 'not_applicable',
    eslint: 'not_applicable',
    candidateTests: 'not_applicable',
    npmAudit: 'not_applicable',
    secrets: 'run',
    commits: 'run',
  },
  java21: {
    typescript: 'not_applicable',
    eslint: 'not_applicable',
    candidateTests: 'not_applicable',
    npmAudit: 'not_applicable',
    secrets: 'run',
    commits: 'run',
  },
};

/** Secciones `skipped` para las señales que no aplican al runtime. */
export function notApplicableSignals(
  runtime: OrgRepoRuntime,
): Pick<StaticSignals, 'typescript' | 'eslint' | 'candidateTests' | 'npmAudit'> {
  const plan = SIGNALS_BY_RUNTIME[runtime];
  const out: Pick<StaticSignals, 'typescript' | 'eslint' | 'candidateTests' | 'npmAudit'> = {};
  if (plan.typescript === 'not_applicable') {
    out.typescript = { status: 'skipped', errors: 0, diagnostics: [] };
  }
  if (plan.eslint === 'not_applicable') {
    out.eslint = { status: 'skipped', config: 'default', errors: 0, warnings: 0, messages: [] };
  }
  if (plan.candidateTests === 'not_applicable') {
    out.candidateTests = {
      status: 'skipped',
      passed: 0,
      failed: 0,
      skipped: 0,
      lineCoveragePct: null,
    };
  }
  if (plan.npmAudit === 'not_applicable') {
    out.npmAudit = { status: 'skipped', critical: 0, high: 0, moderate: 0, low: 0 };
  }
  return out;
}
