import {
  platformAuditListSchema,
  platformOrgDetailSchema,
  platformOrgListSchema,
  platformOverviewSchema,
  type PlatformAuditAction,
  type PlatformAuditList,
  type PlatformOrgDetail,
  type PlatformOrgList,
  type PlatformOrgSort,
  type PlatformOverview,
  type PlatformQuotaUpdateRequest,
  type PlatformSuspendRequest,
  type OrgStatus,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

/** Filtros del listado de empresas tal como los maneja la web (antes de serializar). */
export interface OrgListParams {
  readonly q?: string | undefined;
  readonly status?: OrgStatus | undefined;
  readonly includeDemo?: boolean | undefined;
  readonly sort?: PlatformOrgSort | undefined;
  readonly order?: 'asc' | 'desc' | undefined;
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
}

export interface AuditListParams {
  readonly orgId?: string | undefined;
  readonly action?: PlatformAuditAction | undefined;
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
}

/**
 * Query string con solo los campos definidos, en un orden fijo (URLs estables y fáciles de probar).
 * Los nombres son los de platformOrgListQuerySchema / platformAuditQuerySchema.
 */
export function toQuery(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function orgListQuery(params: OrgListParams): string {
  return toQuery({
    q: params.q?.trim() || undefined,
    status: params.status,
    includeDemo: params.includeDemo ? true : undefined,
    sort: params.sort,
    order: params.order,
    page: params.page,
    pageSize: params.pageSize,
  });
}

export function auditListQuery(params: AuditListParams): string {
  return toQuery({
    orgId: params.orgId,
    action: params.action,
    page: params.page,
    pageSize: params.pageSize,
  });
}

/** Panel de la plataforma (contrato F8, packages/shared/src/platform-admin.ts). */
export function createAdminApi(client: ApiClient = apiClient) {
  const org = (orgId: string) => `/admin/orgs/${encodeURIComponent(orgId)}`;
  return {
    overview(signal?: AbortSignal): Promise<PlatformOverview> {
      return client.json('/admin/overview', { schema: platformOverviewSchema, signal });
    },
    listOrgs(params: OrgListParams, signal?: AbortSignal): Promise<PlatformOrgList> {
      return client.json(`/admin/orgs${orgListQuery(params)}`, {
        schema: platformOrgListSchema,
        signal,
      });
    },
    getOrg(orgId: string, signal?: AbortSignal): Promise<PlatformOrgDetail> {
      return client.json(org(orgId), { schema: platformOrgDetailSchema, signal });
    },
    updateQuotas(orgId: string, body: PlatformQuotaUpdateRequest): Promise<PlatformOrgDetail> {
      return client.json(`${org(orgId)}/quotas`, {
        method: 'PATCH',
        body,
        schema: platformOrgDetailSchema,
      });
    },
    suspend(orgId: string, body: PlatformSuspendRequest): Promise<PlatformOrgDetail> {
      return client.json(`${org(orgId)}/suspend`, { body, schema: platformOrgDetailSchema });
    },
    unsuspend(orgId: string, body: PlatformSuspendRequest): Promise<PlatformOrgDetail> {
      return client.json(`${org(orgId)}/unsuspend`, { body, schema: platformOrgDetailSchema });
    },
    audit(params: AuditListParams, signal?: AbortSignal): Promise<PlatformAuditList> {
      return client.json(`/admin/audit${auditListQuery(params)}`, {
        schema: platformAuditListSchema,
        signal,
      });
    },
  };
}

export const adminApi = createAdminApi();
