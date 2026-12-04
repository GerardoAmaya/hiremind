import {
  HIREMIND_CONFIG_FILE,
  ORG_REPO_MAX_ARCHIVE_BYTES,
  ORG_REPO_MAX_FILES,
  type RepoValidationIssue,
  type RepoValidationResult,
} from '@hiremind/shared';
import { GitHubError, type GitHubGateway } from '../github/github.gateway.js';
import { parseHiremindConfig } from './hiremind-yml.js';
import { resolveOwnStories } from './own-stories.js';

/**
 * Valida el repo base de la empresa en un commit (la HEAD de su rama por defecto si no se da):
 * hiremind.yml válido y topes de tamaño y de archivos (por la API de árboles, sin descargar nada).
 * Reto propio: si declara `stories` como archivo, el markdown debe existir y cumplir el formato;
 * si declara `hidden_tests` (nivel 2), esa carpeta debe tener archivos. El comando `test` no se
 * puede correr aquí (el runner es asíncrono): se comprueba en el sandbox al generar el reto.
 * `gateway` es el de la instalación de la empresa. Un repo que la instalación ya no ve devuelve
 * `not_accessible`; los fallos transitorios de GitHub se propagan (el llamador responde 503).
 */
export async function validateOrgRepo(
  gateway: GitHubGateway,
  repo: { fullName: string; defaultBranch: string },
  now: Date = new Date(),
  pinnedSha?: string,
): Promise<RepoValidationResult> {
  const checkedAt = now.toISOString();
  let sha: string;
  try {
    sha = pinnedSha ?? (await gateway.getBranchHead(repo.fullName, repo.defaultBranch));
  } catch (error) {
    if (error instanceof GitHubError && !error.retryable) {
      return { ok: false, commitSha: null, issues: [{ code: 'not_accessible' }], checkedAt };
    }
    throw error;
  }
  const issues: RepoValidationIssue[] = [];
  let stats;
  let config: ReturnType<typeof parseHiremindConfig>;
  try {
    // Primero hiremind.yml: si declara tests ocultos propios, el árbol cuenta sus archivos.
    config = parseHiremindConfig(
      await gateway.getFileContent(repo.fullName, HIREMIND_CONFIG_FILE, sha),
    );
    const hiddenDir = config.ok ? config.config.hidden_tests : undefined;
    stats = await gateway.getTreeStats(
      repo.fullName,
      sha,
      hiddenDir === undefined ? [] : [hiddenDir],
    );
  } catch (error) {
    if (error instanceof GitHubError && !error.retryable) {
      return { ok: false, commitSha: sha, issues: [{ code: 'not_accessible' }], checkedAt };
    }
    throw error;
  }
  if (stats.truncated || stats.files > ORG_REPO_MAX_FILES) {
    issues.push({ code: 'too_many_files', files: stats.files, maxFiles: ORG_REPO_MAX_FILES });
  }
  if (stats.bytes > ORG_REPO_MAX_ARCHIVE_BYTES) {
    issues.push({ code: 'too_large', bytes: stats.bytes, maxBytes: ORG_REPO_MAX_ARCHIVE_BYTES });
  }
  if (!config.ok) issues.push(...config.issues);
  let storyCount: number | undefined;
  if (config.ok && config.config.stories !== undefined) {
    const file =
      typeof config.config.stories === 'string'
        ? await gateway.getFileContent(repo.fullName, config.config.stories, sha)
        : null;
    const own = resolveOwnStories(config.config, file);
    if (own?.ok === false) issues.push(own.issue);
    else if (own?.ok) storyCount = own.stories.length;
  }
  let hiddenTestFiles: number | undefined;
  if (config.ok && config.config.hidden_tests !== undefined) {
    const dir = config.config.hidden_tests;
    const count = stats.dirFiles?.[dir] ?? 0;
    if (count === 0) issues.push({ code: 'hidden_tests_missing', path: dir });
    else hiddenTestFiles = count;
  }
  if (issues.length > 0 || !config.ok) {
    return { ok: false, commitSha: sha, issues: issues.slice(0, 10), checkedAt };
  }
  return {
    ok: true,
    commitSha: sha,
    config: config.config,
    files: stats.files,
    bytes: stats.bytes,
    ...(storyCount === undefined ? {} : { storyCount }),
    ...(hiddenTestFiles === undefined ? {} : { hiddenTestFiles }),
    checkedAt,
  };
}
