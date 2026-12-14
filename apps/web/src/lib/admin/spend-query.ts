import {
  aiSpendMonths,
  platformAiSpendGroupBySchema,
  type PlatformAiSpendGroupBy,
} from '@hiremind/shared';

/** Estado de "Gasto de IA" que vive en la URL (compartible, con atrás/adelante). */
export interface SpendState {
  readonly groupBy: PlatformAiSpendGroupBy;
  /** YYYY-MM; nulo = el mes en curso (no se escribe en la URL). */
  readonly month: string | null;
  readonly orgId: string | null;
  readonly page: number;
}

export const SPEND_PAGE_SIZE = 20;
export const DEFAULT_SPEND_GROUP: PlatformAiSpendGroupBy = 'task';

interface ParamsLike {
  get(name: string): string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lee la URL en lista blanca; lo inválido vuelve al valor por defecto (la API valida otra vez). */
export function parseSpendState(params: ParamsLike, now = new Date()): SpendState {
  const groupBy = platformAiSpendGroupBySchema.safeParse(params.get('groupBy'));
  const month = params.get('month');
  const orgId = params.get('orgId');
  const page = Number(params.get('page'));
  return {
    groupBy: groupBy.success ? groupBy.data : DEFAULT_SPEND_GROUP,
    month: month !== null && aiSpendMonths(now).includes(month) ? month : null,
    orgId: orgId !== null && UUID_RE.test(orgId) ? orgId : null,
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
  };
}

/** Query de la URL de la web: solo lo que difiere del valor por defecto. */
export function spendStateToSearch(state: SpendState): string {
  const search = new URLSearchParams();
  if (state.groupBy !== DEFAULT_SPEND_GROUP) search.set('groupBy', state.groupBy);
  if (state.month !== null) search.set('month', state.month);
  if (state.orgId !== null) search.set('orgId', state.orgId);
  if (state.page > 1) search.set('page', String(state.page));
  const text = search.toString();
  return text ? `?${text}` : '';
}

/** Query de la API (nombres de platformAiSpendQuerySchema, orden fijo). */
export function spendApiQuery(state: SpendState): string {
  const search = new URLSearchParams();
  search.set('groupBy', state.groupBy);
  if (state.month !== null) search.set('month', state.month);
  if (state.orgId !== null) search.set('orgId', state.orgId);
  search.set('page', String(state.page));
  search.set('pageSize', String(SPEND_PAGE_SIZE));
  return `?${search.toString()}`;
}
