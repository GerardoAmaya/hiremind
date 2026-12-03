import { Inject, Injectable, type Provider } from '@nestjs/common';
import {
  AiError,
  type AiCallRecord,
  type AiCallRecorder,
  type AiService,
  type StructuredRequest,
} from '@hiremind/ai';
import type { ApiEnv, CandidateProfile, JobDraft, JobDraftRequest } from '@hiremind/shared';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';

/** Fachada de IA (`AiService` de packages/ai): elige proveedor, aplica el tope global y registra. */
export const AI_SERVICE = Symbol('AI_SERVICE');
/** Constructores de las peticiones por tarea (prompts versionados de packages/ai/prompts). */
export const AI_REQUESTS = Symbol('AI_REQUESTS');
/** Registro de llamadas en la tabla AiCall, para pasarlo a `createAiService`. */
export const AI_CALL_RECORDER = Symbol('AI_CALL_RECORDER');

/**
 * Una función por tarea. La API nunca escribe prompts: solo pide la petición ya armada a
 * packages/ai y la ejecuta con AiService.
 */
export interface AiRequestBuilders {
  cvProfile(input: { pdf: Uint8Array }): StructuredRequest<CandidateProfile>;
  jobDraft(input: JobDraftRequest): StructuredRequest<JobDraft>;
}

const notConfigured = (): AiError => new AiError('provider_unavailable', 'AI not configured');

/**
 * Mientras `createAiService` y los prompts de F2 no estén conectados, toda tarea de IA falla de
 * forma controlada (503 ai_unavailable). La integración solo reemplaza estas dos fábricas.
 */
export function createUnconfiguredAiService(): AiService {
  return {
    run: () => Promise.reject(notConfigured()),
  };
}

export function createUnconfiguredAiRequests(): AiRequestBuilders {
  return {
    cvProfile: () => {
      throw notConfigured();
    },
    jobDraft: () => {
      throw notConfigured();
    },
  };
}

/** AiCallRecorder sobre Prisma. Cada fila queda en la empresa de la llamada (RLS). */
@Injectable()
export class PrismaAiCallRecorder implements AiCallRecorder {
  constructor(private readonly db: DbService) {}

  async record(call: AiCallRecord): Promise<void> {
    const data = {
      task: call.task,
      provider: call.provider,
      model: call.model,
      promptRef: call.promptRef,
      inputTokens: call.inputTokens,
      outputTokens: call.outputTokens,
      costUsd: call.costUsd,
      latencyMs: Math.round(call.latencyMs),
      success: call.success,
      errorCode: call.errorCode,
    };
    if (call.organizationId === null) {
      await this.db.withoutOrg((tx) =>
        tx.aiCall.create({ data: { ...data, organizationId: null } }),
      );
      return;
    }
    await this.db.asOrg(call.organizationId, (tx) =>
      tx.aiCall.create({ data: { ...data, organizationId: call.organizationId } }),
    );
  }

  monthToDateCostUsd(): Promise<number> {
    const now = new Date();
    return this.db.aiCostSince(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  }
}

/**
 * Cuota diaria de llamadas de IA por empresa (además del tope global de gasto de AiService).
 * Cuenta todas las llamadas del día UTC, exitosas o no, para que reintentar no la evada.
 */
@Injectable()
export class AiQuotaService {
  constructor(
    private readonly db: DbService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  async assertAvailable(orgId: string): Promise<void> {
    const now = new Date();
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const used = await this.db.asOrg(orgId, (tx) =>
      tx.aiCall.count({ where: { createdAt: { gte: since } } }),
    );
    if (used >= this.env.AI_DAILY_CALLS_PER_ORG) {
      throw new AiError('quota_exceeded', 'Daily AI quota reached');
    }
  }
}

export interface AiProviderOverrides {
  aiService?: AiService;
  aiRequests?: AiRequestBuilders;
}

/** Proveedores de IA de la app. En la integración, aquí se conecta `createAiService` real. */
export function aiProviders(overrides: AiProviderOverrides = {}): Provider[] {
  return [
    { provide: AI_CALL_RECORDER, useClass: PrismaAiCallRecorder },
    {
      provide: AI_SERVICE,
      useFactory: () => overrides.aiService ?? createUnconfiguredAiService(),
    },
    {
      provide: AI_REQUESTS,
      useFactory: () => overrides.aiRequests ?? createUnconfiguredAiRequests(),
    },
    AiQuotaService,
  ];
}
