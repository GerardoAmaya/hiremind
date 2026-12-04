import { Injectable } from '@nestjs/common';
import {
  generatedOrgRepoChallengeSchema,
  ORG_REPO_MAX_ARCHIVE_BYTES,
  type GeneratedOrgRepoChallenge,
} from '@hiremind/shared';
import { loadSampleChallenge } from '../challenge-samples.js';
import { GitHubGateway } from '../github/github.gateway.js';
import { extractTarball, type SnapshotEntry } from './tarball.js';

export interface SnapshotSource {
  installationId: number;
  /** Cuenta dueña de la instalación (organización o usuario de la empresa). */
  owner: string;
  repoFullName: string;
  commitSha: string;
}

/** Nombre de la muestra de F4.6 (queda en Challenge.promptVersion como `fixture:<nombre>`). */
export const ORG_REPO_SAMPLE = 'sample-org-repo';

/**
 * Snapshot del repo base de la empresa en el commit fijado: tarball descargado con el token de SU
 * instalación (tope de bytes en el stream) y extraído en memoria con las reglas de tarball.ts.
 * Nunca toca el disco ni guarda el código de la empresa fuera de GitHub.
 */
@Injectable()
export class OrgRepoSnapshotService {
  constructor(private readonly github: GitHubGateway) {}

  async load(source: SnapshotSource): Promise<SnapshotEntry[]> {
    const gateway = this.github.forInstallation(source.installationId, source.owner);
    const gz = await gateway.downloadTarball(
      source.repoFullName,
      source.commitSha,
      ORG_REPO_MAX_ARCHIVE_BYTES,
    );
    return extractTarball(gz);
  }
}

/**
 * Muestra determinista de F4.6 para CHALLENGE_GEN_SOURCE=fixture (tests y QA local, nunca IA):
 * el reto de la muestra API del runner (validado de punta a punta) con su referencia como
 * escrituras de archivos sobre el snapshot. Prohibido en producción (apiEnvSchema).
 */
export async function loadSampleOrgRepoChallenge(): Promise<GeneratedOrgRepoChallenge> {
  const sample = await loadSampleChallenge('API');
  return generatedOrgRepoChallengeSchema.parse({
    title: sample.title,
    businessContext: sample.businessContext,
    stories: sample.stories,
    contract: sample.contract,
    hiddenTests: sample.hiddenTests,
    referenceSolution: sample.referenceSolution,
  });
}
