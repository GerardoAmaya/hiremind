import {
  platformAiSpendSchema,
  platformAuditListSchema,
  platformOrgActivityListSchema,
  platformOrgDetailSchema,
  platformOrgListSchema,
  platformOverviewSchema,
  platformUserDetailSchema,
  platformUserListSchema,
  type PlatformAiSpend,
  type PlatformAuditAction,
  type PlatformAuditList,
  type PlatformCreateOrgRequest,
  type PlatformInviteRequest,
  type PlatformOrgActivityList,
  type PlatformOrgDetail,
  type PlatformOrgList,
  type PlatformOrgSort,
  type PlatformOverview,
  type PlatformQuotaUpdateRequest,
  type PlatformSuspendRequest,
  type PlatformUserDetail,
  type PlatformUserList,
  type PlatformUserSort,
  type PlatformUserSuspendRequest,
  type OrgStatus,
  type UserStatus,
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

/** Filtros del listado de personas (antes de serializar). */
export interface UserListParams {
  readonly q?: string | undefined;
  readonly status?: UserStatus | undefined;
  readonly platformAdmin?: boolean | undefined;
  readonly includeDemo?: boolean | undefined;
  readonly sort?: PlatformUserSort | undefined;
  readonly order?: 'asc' | 'desc' | undefined;
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
}

export interface AuditListParams {
  readonly orgId?: string | undefined;
  readonly userId?: string | undefined;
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

export function userListQuery(params: UserListParams): string {
  return toQuery({
    q: params.q?.trim() || undefined,
    status: params.status,
    platformAdmin: params.platformAdmin,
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
    userId: params.userId,
    action: params.action,
    page: params.page,
    pageSize: params.pageSize,
  });
}

/** Panel de la plataforma (contrato F8, packages/shared/src/platform-admin.ts). */
export function createAdminApi(client: ApiClient = apiClient) {
  const org = (orgId: string) => `/admin/orgs/${encodeURIComponent(orgId)}`;
  const user = (userId: string) => `/admin/users/${encodeURIComponent(userId)}`;
  return {
    overview(signal?: AbortSignal): Promise<PlatformOverview> {
      return client.json('/admin/overview', { schema: platformOverviewSchema, signal });
    },
    /** Gasto de IA del mes (query ya serializada con `spendApiQuery`). */
    aiSpend(query: string, signal?: AbortSignal): Promise<PlatformAiSpend> {
      return client.json(`/admin/ai-spend${query}`, { schema: platformAiSpendSchema, signal });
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
    /** Actividad de la empresa por página (cursor opaco de la respuesta anterior). */
    orgActivity(
      orgId: string,
      page: { cursor?: string | undefined; limit?: number | undefined } = {},
      signal?: AbortSignal,
    ): Promise<PlatformOrgActivityList> {
      return client.json(
        `${org(orgId)}/activity${toQuery({ cursor: page.cursor, limit: page.limit })}`,
        {
          schema: platformOrgActivityListSchema,
          signal,
        },
      );
    },
    createOrg(body: PlatformCreateOrgRequest): Promise<PlatformOrgDetail> {
      return client.json('/admin/orgs', { body, schema: platformOrgDetailSchema });
    },
    invite(orgId: string, body: PlatformInviteRequest): Promise<PlatformOrgDetail> {
      return client.json(`${org(orgId)}/invitations`, { body, schema: platformOrgDetailSchema });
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
    listUsers(params: UserListParams, signal?: AbortSignal): Promise<PlatformUserList> {
      return client.json(`/admin/users${userListQuery(params)}`, {
        schema: platformUserListSchema,
        signal,
      });
    },
    getUser(userId: string, signal?: AbortSignal): Promise<PlatformUserDetail> {
      return client.json(user(userId), { schema: platformUserDetailSchema, signal });
    },
    suspendUser(userId: string, body: PlatformUserSuspendRequest): Promise<PlatformUserDetail> {
      return client.json(`${user(userId)}/suspend`, { body, schema: platformUserDetailSchema });
    },
    reactivateUser(userId: string, body: PlatformUserSuspendRequest): Promise<PlatformUserDetail> {
      return client.json(`${user(userId)}/reactivate`, { body, schema: platformUserDetailSchema });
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
