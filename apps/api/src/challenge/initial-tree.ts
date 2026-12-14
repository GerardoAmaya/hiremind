import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  ORG_REPO_MAX_ARCHIVE_BYTES,
  type ChallengeTemplateKey,
  type GeneratedFile,
  type HiremindConfig,
} from '@hiremind/shared';
import { decodeBundle } from '@hiremind/shared/node';
import { StorageService } from '../storage/storage.service.js';
import {
  BUILTIN_TEMPLATE_REPOS,
  GitHubError,
  GitHubGateway,
  isRepoTemplate,
  type SnapshotFile,
} from './github/github.gateway.js';
import { stripHiddenTests } from './org-repo/hidden-tests.js';
import { extractTarball, type SnapshotEntry } from './org-repo/tarball.js';

export interface InitialTreeInput {
  /** Archivos de partida: la plantilla de HireMind o el snapshot del repo de la empresa. */
  base: readonly SnapshotEntry[];
  /** hiremind.yml del repo de la empresa: su carpeta `hidden_tests` nunca entra al árbol. */
  config?: Pick<HiremindConfig, 'hidden_tests'>;
  /** QA: la app con fallas sembradas, que reemplaza archivos de la plantilla por ruta. */
  overlay?: readonly Pick<GeneratedFile, 'path' | 'content'>[];
  /** CHALLENGE.md ya renderizado (con o sin hora límite). */
  challengeMarkdown: string;
}

/**
 * Árbol INICIAL de un repo de reto: exactamente lo que recibe un candidato al empezar (plantilla o
 * snapshot de la empresa sin sus tests ocultos, la app QA y CHALLENGE.md con las historias, las
 * reglas y el contrato público). Es la ÚNICA función que arma ese árbol: la usan el repo de cada
 * candidato en la organización de la empresa y el repo de la vacante, así lo que el candidato no
 * debe ver (tests ocultos, solución de referencia, lista de fallas) queda fuera por construcción:
 * ninguna de esas cosas es una entrada de esta función.
 */
export function buildInitialTree(input: InitialTreeInput): SnapshotFile[] {
  const overlayPaths = new Set((input.overlay ?? []).map((f) => f.path));
  const base = stripHiddenTests(input.base, input.config ?? {})
    .filter((f) => f.path.toLowerCase() !== 'challenge.md' && !overlayPaths.has(f.path))
    .map((f) => ({ path: f.path, content: f.content, executable: f.executable }));
  const overlay = (input.overlay ?? [])
    .filter((f) => f.path.toLowerCase() !== 'challenge.md')
    .map((f) => ({ path: f.path, content: Buffer.from(f.content, 'utf8'), executable: false }));
  return [
    ...base,
    ...overlay,
    {
      path: 'CHALLENGE.md',
      content: Buffer.from(input.challengeMarkdown, 'utf8'),
      executable: false,
    },
  ];
}

/** Huella del contenido del árbol (rutas, modo y bytes): decide si hace falta un commit nuevo. */
export function treeDigest(files: readonly SnapshotFile[]): string {
  const hash = createHash('sha256');
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    hash.update(`${file.path}\0${file.executable ? '1' : '0'}\0${String(file.content.length)}\0`);
    hash.update(file.content);
  }
  return hash.digest('hex');
}

/** Ramas por defecto que se prueban en los repos plantilla de la organización de retos. */
const TEMPLATE_BRANCHES = ['main', 'master'] as const;

/** Descarga de las bases del árbol inicial (plantilla de HireMind y paquete de la app QA). */
@Injectable()
export class InitialTreeSources {
  constructor(
    private readonly github: GitHubGateway,
    private readonly storage: StorageService,
  ) {}

  /** Archivos de la plantilla curada (con la instalación por defecto de la organización de retos). */
  async templateFiles(template: ChallengeTemplateKey): Promise<SnapshotEntry[]> {
    if (!isRepoTemplate(template)) throw new GitHubError('no_template_repo', false);
    const repo = `${this.github.org}/${BUILTIN_TEMPLATE_REPOS[template]}`;
    let lastError: unknown = new GitHubError('no_template_repo', false);
    for (const branch of TEMPLATE_BRANCHES) {
      try {
        const sha = await this.github.getBranchHead(repo, branch);
        const gz = await this.github.downloadTarball(repo, sha, ORG_REPO_MAX_ARCHIVE_BYTES);
        return extractTarball(gz);
      } catch (error) {
        lastError = error;
        // Solo se prueba la otra rama si esta no existe; un fallo de red o de tamaño se propaga.
        if (!(error instanceof GitHubError) || error.retryable) throw error;
      }
    }
    throw lastError;
  }

  /** App QA con todas las fallas, tal como la recibe el candidato (nunca la referencia ni los tests). */
  async appBundle(key: string): Promise<GeneratedFile[]> {
    return decodeBundle(Buffer.from(await this.storage.get(key)));
  }
}
