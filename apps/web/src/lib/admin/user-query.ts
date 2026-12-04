import {
  PLATFORM_SEARCH_MAX,
  platformUserSortSchema,
  userStatusSchema,
  type PlatformUserSort,
  type UserStatus,
} from '@hiremind/shared';

/** Filtro de admins de la plataforma: todos, solo admins o sin admins. */
export type AdminFilter = 'all' | 'admins' | 'members';

/** Estado del listado de personas que vive en la URL (compartible y con atrás/adelante). */
export interface UserListState {
  readonly q: string;
  readonly status: UserStatus | null;
  readonly admin: AdminFilter;
  readonly includeDemo: boolean;
  readonly sort: PlatformUserSort;
  readonly order: 'asc' | 'desc';
  readonly page: number;
}

export const USER_PAGE_SIZE = 20;
export const DEFAULT_USER_STATE: UserListState = {
  q: '',
  status: null,
  admin: 'all',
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

/** Lee la URL en lista blanca; lo inválido vuelve al valor por defecto (la API valida otra vez). */
export function parseUserState(params: ParamsLike): UserListState {
  const status = userStatusSchema.safeParse(params.get('status'));
  const sort = platformUserSortSchema.safeParse(params.get('sort'));
  const order = params.get('order');
  const admin = params.get('admin');
  return {
    q: (params.get('q') ?? '').slice(0, PLATFORM_SEARCH_MAX),
    status: status.success ? status.data : null,
    admin: admin === 'admins' || admin === 'members' ? admin : 'all',
    includeDemo: params.get('includeDemo') === 'true',
    sort: sort.success ? sort.data : DEFAULT_USER_STATE.sort,
    order: order === 'asc' || order === 'desc' ? order : DEFAULT_USER_STATE.order,
    page: positiveInt(params.get('page'), 10_000),
  };
}

/** Query de la URL de la web: solo lo que difiere del valor por defecto. */
export function userStateToSearch(state: UserListState): string {
  const search = new URLSearchParams();
  if (state.q.trim()) search.set('q', state.q.trim());
  if (state.status) search.set('status', state.status);
  if (state.admin !== 'all') search.set('admin', state.admin);
  if (state.includeDemo) search.set('includeDemo', 'true');
  if (state.sort !== DEFAULT_USER_STATE.sort || state.order !== DEFAULT_USER_STATE.order) {
    search.set('sort', state.sort);
    search.set('order', state.order);
  }
  if (state.page > 1) search.set('page', String(state.page));
  const text = search.toString();
  return text ? `?${text}` : '';
}

/** Filtro de admins tal como lo espera la API (`platformAdmin=true|false` o ausente). */
export function platformAdminParam(admin: AdminFilter): boolean | undefined {
  if (admin === 'admins') return true;
  if (admin === 'members') return false;
  return undefined;
}

/** Clic en una cabecera: misma columna invierte; otra arranca (nombre A-Z, fechas recientes primero). */
export function nextUserSort(
  state: UserListState,
  sort: PlatformUserSort,
): Pick<UserListState, 'sort' | 'order'> {
  if (state.sort === sort) return { sort, order: state.order === 'asc' ? 'desc' : 'asc' };
  return { sort, order: sort === 'name' ? 'asc' : 'desc' };
}
