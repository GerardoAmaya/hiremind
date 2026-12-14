import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { AiError, type AiService } from '@hiremind/ai';
import { candidateProfileSchema } from '@hiremind/shared';
import {
  AI_REQUESTS,
  AI_SERVICE,
  AiQuotaService,
  type AiRequestBuilders,
} from '../ai/ai.providers.js';
import { extractPdfLinks, profileLinksFromPdf } from '../candidate-account/pdf-links.js';
import { DbService } from '../db/db.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { StorageService } from '../storage/storage.service.js';

export const CV_PROFILE_JOB = 'cv_profile';

/** Payload del trabajo: solo ids (nada de PII en la cola). */
export interface CvProfileJob {
  organizationId: string;
  candidateId: string;
}

/** Intentos totales de la extracción (1 + 2 reintentos con backoff). */
export const CV_PROFILE_ATTEMPTS = 3;

/** Proveedor caído o timeout: vale la pena reintentar. Cuota, tope o salida inválida: no. */
export function isRetryableAiFailure(error: unknown): boolean {
  if (error instanceof AiError) {
    return error.code === 'provider_unavailable' || error.code === 'timeout';
  }
  // Fallos de infraestructura (almacenamiento, red) también se reintentan.
  return true;
}

/**
 * Extracción asíncrona del perfil del CV con IA (tarea `cv_profile`). Lee el PDF del almacenamiento,
 * aplica la cuota de la empresa, valida la respuesta con Zod y guarda READY o FAILED.
 */
@Injectable()
export class CvProfileProcessor implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly queue: JobQueue,
    private readonly quota: AiQuotaService,
    @Inject(AI_SERVICE) private readonly ai: AiService,
    @Inject(AI_REQUESTS) private readonly requests: AiRequestBuilders,
  ) {}

  onModuleInit(): void {
    this.queue.register<CvProfileJob>({
      name: CV_PROFILE_JOB,
      attempts: CV_PROFILE_ATTEMPTS,
      handle: (job) => this.process(job),
      isRetryable: isRetryableAiFailure,
      onFailure: (job) => this.markFailed(job),
    });
  }

  async process(job: CvProfileJob): Promise<void> {
    const candidate = await this.db.asOrg(job.organizationId, (tx) =>
      tx.candidate.findUnique({
        where: { id: job.candidateId },
        select: { cvKey: true, profileStatus: true },
      }),
    );
    // Borrado o sin CV mientras esperaba: no hay nada que hacer.
    if (candidate?.cvKey == null || candidate.profileStatus !== 'PENDING') return;

    const pdf = await this.storage.get(candidate.cvKey);
    await this.quota.assertAvailable(job.organizationId);
    const request = this.requests.cvProfile({ pdf });
    const result = await this.ai.run(request, { organizationId: job.organizationId });
    const profile = candidateProfileSchema.safeParse(result);
    if (!profile.success) throw new AiError('invalid_output', 'CV profile failed validation');
    // Perfiles de GitHub y LinkedIn enlazados en el PDF: lectura local, sin IA y sin visitarlos.
    // Va DESPUÉS de la IA: corre en un worker y no debe retrasar la llamada ni su registro.
    const links = profileLinksFromPdf(await extractPdfLinks(pdf).catch(() => []));

    await this.db.asOrg(job.organizationId, (tx) =>
      tx.candidate.updateMany({
        where: { id: job.candidateId, profileStatus: 'PENDING' },
        data: {
          profileStatus: 'READY',
          profile: profile.data,
          links,
          profilePromptRef: request.promptRef,
        },
      }),
    );
  }

  private async markFailed(job: CvProfileJob): Promise<void> {
    await this.db.asOrg(job.organizationId, (tx) =>
      tx.candidate.updateMany({
        where: { id: job.candidateId, profileStatus: 'PENDING' },
        data: { profileStatus: 'FAILED' },
      }),
    );
  }
}
