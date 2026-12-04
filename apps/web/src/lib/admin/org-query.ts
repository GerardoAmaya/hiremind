import {
  orgStatusSchema,
  PLATFORM_SEARCH_MAX,
  platformAuditActionSchema,
  platformOrgSortSchema,
  type OrgStatus,
  type PlatformAuditAction,
  type PlatformOrgSort,
} from '@hiremind/shared';

/** Estado del listado de empresas que vive en la URL (compartible y con atrás/adelante). */
export interface OrgListState {
  readonly q: string;
  readonly status: OrgStatus | null;
  readonly includeDemo: boolean;
  readonly sort: PlatformOrgSort;
  readonly order: 'asc' | 'desc';
  readonly page: number;
}

export const ORG_PAGE_SIZE = 20;
export const DEFAULT_ORG_STATE: OrgListState = {
  q: '',
  status: null,
  includeDemo: false,
  sort: 'createdAt',
  order: 'desc',
  page: 1,
};

interface ParamsLike {
  get(name: string): string | null;
}

function positiveInt(raw: string | null, max: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : 1;
}

/**
 * Lee la URL en lista blanca: lo que no sea válido vuelve al valor por defecto (la API valida
 * de nuevo con platformOrgListQuerySchema).
 */
export function parseOrgState(params: ParamsLike): OrgListState {
  const status = orgStatusSchema.safeParse(params.get('status'));
  const sort = platformOrgSortSchema.safeParse(params.get('sort'));
  const order = params.get('order');
  return {
    q: (params.get('q') ?? '').slice(0, PLATFORM_SEARCH_MAX),
    status: status.success ? status.data : null,
    includeDemo: params.get('includeDemo') === 'true',
    sort: sort.success ? sort.data : DEFAULT_ORG_STATE.sort,
    order: order === 'asc' || order === 'desc' ? order : DEFAULT_ORG_STATE.order,
    page: positiveInt(params.get('page'), 10_000),
  };
}

/** Query de la URL de la web: solo lo que difiere del valor por defecto. */
export function orgStateToSearch(state: OrgListState): string {
  const search = new URLSearchParams();
  if (state.q.trim()) search.set('q', state.q.trim());
  if (state.status) search.set('status', state.status);
  if (state.includeDemo) search.set('includeDemo', 'true');
  if (state.sort !== DEFAULT_ORG_STATE.sort || state.order !== DEFAULT_ORG_STATE.order) {
    search.set('sort', state.sort);
    search.set('order', state.order);
  }
  if (state.page > 1) search.set('page', String(state.page));
  const text = search.toString();
  return text ? `?${text}` : '';
}

/** Clic en una cabecera: misma columna invierte; otra columna arranca (nombre A-Z, el resto mayor primero). */
export function nextOrgSort(
  state: OrgListState,
  sort: PlatformOrgSort,
): Pick<OrgListState, 'sort' | 'order'> {
  if (state.sort === sort) return { sort, order: state.order === 'asc' ? 'desc' : 'asc' };
  return { sort, order: sort === 'name' ? 'asc' : 'desc' };
}

export function totalPages(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

// ---------- Bitácora ----------

export interface AuditState {
  readonly orgId: string | null;
  readonly userId: string | null;
  readonly action: PlatformAuditAction | null;
  readonly page: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseAuditState(params: ParamsLike): AuditState {
  const action = platformAuditActionSchema.safeParse(params.get('action'));
  const orgId = params.get('orgId');
  const userId = params.get('userId');
  return {
    orgId: orgId && UUID_RE.test(orgId) ? orgId : null,
    userId: userId && UUID_RE.test(userId) ? userId : null,
    action: action.success ? action.data : null,
    page: positiveInt(params.get('page'), 10_000),
  };
}

export function auditStateToSearch(state: AuditState): string {
  const search = new URLSearchParams();
  if (state.orgId) search.set('orgId', state.orgId);
  if (state.userId) search.set('userId', state.userId);
  if (state.action) search.set('action', state.action);
  if (state.page > 1) search.set('page', String(state.page));
  const text = search.toString();
  return text ? `?${text}` : '';
}
