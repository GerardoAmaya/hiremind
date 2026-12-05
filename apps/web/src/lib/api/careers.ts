import {
  applicationConfirmedSchema,
  applicationDeletionSchema,
  applicationInvitedSchema,
  applicationListSchema,
  applicationSchema,
  applicationSummarySchema,
  careersMetricsSchema,
  careersSettingsSchema,
  jobSchema,
  type Application,
  type ApplicationConfirmed,
  type ApplicationInvited,
  type ApplicationListQuery,
  type ApplicationSummary,
  type CareersMetrics,
  type CareersMetricsRange,
  type CareersProfileInput,
  type CareersSettings,
  type Job,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

const seg = encodeURIComponent;

/** Datos del formulario de aplicación (todo texto salvo el PDF). */
export interface ApplyPayload {
  name: string;
  email: string;
  links: string;
  motivation: string;
  consentVersion: string;
  locale: 'es' | 'en';
  turnstileToken?: string | undefined;
  cv: File;
}

/** Página pública (aspirante) y bandeja de la empresa (contrato careers.ts). */
export function createCareersApi(client: ApiClient = apiClient) {
  const org = (orgId: string) => `/orgs/${seg(orgId)}`;
  return {
    // El envío del formulario va por lib/careers/upload.ts (XHR, para mostrar el avance de subida).
    confirm(token: string): Promise<ApplicationConfirmed> {
      return client.json('/careers/applications/confirm', {
        body: { token },
        schema: applicationConfirmedSchema,
        refreshOnUnauthorized: false,
      });
    },
    async deleteData(token: string): Promise<void> {
      await client.json('/careers/applications/delete', {
        body: { token },
        schema: applicationDeletionSchema,
        refreshOnUnauthorized: false,
      });
    },

    // ---------- Empresa ----------
    async listApplications(
      orgId: string,
      query: Partial<ApplicationListQuery> = {},
      signal?: AbortSignal,
    ): Promise<Application[]> {
      const params = new URLSearchParams();
      if (query.jobId) params.set('jobId', query.jobId);
      if (query.status) params.set('status', query.status);
      const qs = params.size > 0 ? `?${params.toString()}` : '';
      const list = await client.json(`${org(orgId)}/applications${qs}`, {
        schema: applicationListSchema,
        signal,
      });
      return list.items;
    },
    summary(orgId: string, signal?: AbortSignal): Promise<ApplicationSummary> {
      return client.json(`${org(orgId)}/applications/summary`, {
        schema: applicationSummarySchema,
        signal,
      });
    },
    review(orgId: string, id: string): Promise<Application> {
      return client.json(`${org(orgId)}/applications/${seg(id)}/review`, {
        method: 'POST',
        schema: applicationSchema,
      });
    },
    reject(orgId: string, id: string): Promise<Application> {
      return client.json(`${org(orgId)}/applications/${seg(id)}/reject`, {
        method: 'POST',
        schema: applicationSchema,
      });
    },
    invite(orgId: string, id: string): Promise<ApplicationInvited> {
      return client.json(`${org(orgId)}/applications/${seg(id)}/invite`, {
        method: 'POST',
        schema: applicationInvitedSchema,
      });
    },
    /** Métricas de la página de empleos (OWNER y RECRUITER). */
    metrics(
      orgId: string,
      days: CareersMetricsRange,
      signal?: AbortSignal,
    ): Promise<CareersMetrics> {
      return client.json(`${org(orgId)}/careers/metrics?days=${String(days)}`, {
        schema: careersMetricsSchema,
        signal,
      });
    },
    settings(orgId: string, signal?: AbortSignal): Promise<CareersSettings> {
      return client.json(`${org(orgId)}/careers`, { schema: careersSettingsSchema, signal });
    },
    updateSlug(orgId: string, slug: string): Promise<CareersSettings> {
      return client.json(`${org(orgId)}/careers`, {
        method: 'PUT',
        body: { slug },
        schema: careersSettingsSchema,
      });
    },
    /** Marca de la página pública (solo OWNER). */
    updateProfile(orgId: string, profile: CareersProfileInput): Promise<CareersSettings> {
      return client.json(`${org(orgId)}/careers/profile`, {
        method: 'PUT',
        body: profile,
        schema: careersSettingsSchema,
      });
    },
    uploadLogo(orgId: string, file: File): Promise<CareersSettings> {
      const form = new FormData();
      form.append('logo', file);
      return client.json(`${org(orgId)}/careers/logo`, {
        method: 'PUT',
        body: form,
        schema: careersSettingsSchema,
      });
    },
    deleteLogo(orgId: string): Promise<CareersSettings> {
      return client.json(`${org(orgId)}/careers/logo`, {
        method: 'DELETE',
        schema: careersSettingsSchema,
      });
    },
    publish(orgId: string, jobId: string, published: boolean): Promise<Job> {
      return client.json(`${org(orgId)}/jobs/${seg(jobId)}/publish`, {
        body: { published },
        schema: jobSchema,
      });
    },
  };
}

export const careersApi = createCareersApi();

/** Ruta pública de la página de empleos de una empresa (y de un puesto). */
export function careersPath(slug: string, jobId?: string): string {
  return jobId ? `/careers/${seg(slug)}/${seg(jobId)}` : `/careers/${seg(slug)}`;
}
