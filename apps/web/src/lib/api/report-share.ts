import {
  reportShareCreatedSchema,
  reportShareListSchema,
  sharedReportViewSchema,
  type ReportShareList,
  type ReportShareTtl,
  type SharedReportView,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

const seg = encodeURIComponent;

/**
 * Compartir el informe (packages/shared/src/report-share.ts): enlaces de solo lectura que vencen.
 * El reclutador los crea, lista y revoca; la página pública /r/[token] abre la vista.
 */
export function createReportShareApi(client: ApiClient = apiClient) {
  const base = (orgId: string, interviewId: string) =>
    `/orgs/${seg(orgId)}/interviews/${seg(interviewId)}/report/shares`;
  return {
    /**
     * 201 con el token (única vez que viaja). 409 si el informe no está listo o hay tope.
     * `includeDecision`: la página pública muestra la decisión (etiqueta y fecha); por defecto no.
     */
    create(
      orgId: string,
      interviewId: string,
      expiresInDays: ReportShareTtl,
      options: { includeDecision?: boolean } = {},
    ) {
      return client.json(base(orgId, interviewId), {
        method: 'POST',
        body: options.includeDecision
          ? { expiresInDays, includeDecision: true }
          : { expiresInDays },
        schema: reportShareCreatedSchema,
      });
    },
    list(orgId: string, interviewId: string, signal?: AbortSignal): Promise<ReportShareList> {
      return client.json(base(orgId, interviewId), { schema: reportShareListSchema, signal });
    },
    /** 204, idempotente. */
    revoke(orgId: string, interviewId: string, shareId: string): Promise<void> {
      return client.send(`${base(orgId, interviewId)}/${seg(shareId)}`, { method: 'DELETE' });
    },
    /** Vista pública: el token va en el body. Cualquier enlace que no abre da el mismo 404. */
    view(token: string, signal?: AbortSignal): Promise<SharedReportView> {
      return client.json('/public/report-shares/view', {
        method: 'POST',
        body: { token },
        schema: sharedReportViewSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
  };
}

export const reportShareApi = createReportShareApi();

/** Enlace público que se copia (origen propio, nunca uno enviado por el usuario). */
export function shareUrl(origin: string, token: string): string {
  return `${origin}/r/${encodeURIComponent(token)}`;
}
