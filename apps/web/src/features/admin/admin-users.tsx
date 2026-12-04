'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  PLATFORM_SEARCH_MAX,
  userStatusSchema,
  type PlatformUserList,
  type PlatformUserListItem,
  type PlatformUserSort,
} from '@hiremind/shared';
import {
  Button,
  Checkbox,
  Notice,
  PageHeader,
  SelectField,
  Skeleton,
  SortHeader,
  StatusChip,
  Tag,
  TextField,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState, TableSkeleton } from '@/features/shell/load-state';
import { useResource } from '@/features/shell/use-resource';
import {
  nextUserSort,
  parseUserState,
  platformAdminParam,
  USER_PAGE_SIZE,
  userStateToSearch,
  type AdminFilter,
  type UserListState,
} from '@/lib/admin/user-query';
import { adminApi } from '@/lib/api/admin';
import { useAdminFormat } from './format';
import { InvitePersonDialog } from './invite-dialogs';
import { Pagination } from './pagination';
import { AuthMethods, userStatusView } from './user-bits';

const BASE = '/admin/users';
const SEARCH_DEBOUNCE_MS = 300;
/** Empresas que se muestran por fila antes del "+N". */
const ORGS_INLINE = 2;

/**
 * Personas: todas las cuentas con acceso a la plataforma (búsqueda, filtros, orden y paginación
 * del lado del servidor, con el estado en la URL). Abre una para suspenderla o reactivarla.
 */
export function AdminUsers() {
  const t = useTranslations('admin.users');
  const router = useRouter();
  const searchParams = useSearchParams();
  const state = parseUserState(searchParams);
  const search = userStateToSearch(state);
  const [query, setQuery] = useState(state.q);
  const lastPushed = useRef(state.q);
  const [inviting, setInviting] = useState(false);
  // Aviso tras invitar: la persona aparece en la lista solo cuando acepta.
  const [sent, setSent] = useState<{ email: string; org: string; orgId: string } | null>(null);

  const navigate = (patch: Partial<UserListState>) => {
    router.replace(`${BASE}${userStateToSearch({ ...state, ...patch })}`, { scroll: false });
  };

  // Búsqueda con espera: no se pide una página por cada tecla.
  useEffect(() => {
    if (query === lastPushed.current) return;
    const timer = setTimeout(() => {
      lastPushed.current = query;
      // Si ya se abrió una persona (la transición de página aún no desmontó la lista), la búsqueda
      // pendiente no debe arrastrar de vuelta al listado.
      if (window.location.pathname.startsWith(`${BASE}/`)) return;
      router.replace(`${BASE}${userStateToSearch({ ...state, q: query, page: 1 })}`, {
        scroll: false,
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
    // `state` se deriva de la URL en cada render; solo la búsqueda escrita dispara este efecto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, router]);

  const { state: resource, reload } = useResource(`admin:users:${search}`, (signal) =>
    adminApi.listUsers(
      {
        q: state.q,
        status: state.status ?? undefined,
        platformAdmin: platformAdminParam(state.admin),
        includeDemo: state.includeDemo,
        sort: state.sort,
        order: state.order,
        page: state.page,
        pageSize: USER_PAGE_SIZE,
      },
      signal,
    ),
  );

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Button
            data-tour="admin-user-invite"
            onClick={() => {
              setInviting(true);
            }}
          >
            + {t('invite')}
          </Button>
        }
      />
      <InvitePersonDialog
        open={inviting}
        org={null}
        onClose={() => {
          setInviting(false);
        }}
        onDone={(detail, email) => {
          setInviting(false);
          setSent({
            email,
            org: detail.organization.name,
            orgId: detail.organization.id,
          });
        }}
      />
      {sent ? (
        <Notice tone="pass">
          {t('sent', { email: sent.email, org: sent.org })}{' '}
          <Link
            href={`/admin/orgs/${encodeURIComponent(sent.orgId)}`}
            className="font-mono text-xs text-amber-text underline"
          >
            {t('sentLink')}
          </Link>
        </Notice>
      ) : null}

      <UserCounts counts={resource.status === 'ready' ? resource.data.counts : null} />

      <form
        role="search"
        aria-label={t('filters')}
        data-tour="admin-user-filters"
        className="grid grid-cols-1 gap-4 border border-border bg-panel p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-end xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          lastPushed.current = query;
          navigate({ q: query, page: 1 });
        }}
      >
        <TextField
          id="admin-user-search"
          type="search"
          label={t('search')}
          placeholder={t('searchPlaceholder')}
          maxLength={PLATFORM_SEARCH_MAX}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        <SelectField
          id="admin-user-status"
          label={t('status')}
          value={state.status ?? ''}
          onChange={(event) => {
            const parsed = userStatusSchema.safeParse(event.target.value);
            navigate({ status: parsed.success ? parsed.data : null, page: 1 });
          }}
        >
          <option value="">{t('statusAll')}</option>
          <option value="ACTIVE">{t('statuses.ACTIVE')}</option>
          <option value="SUSPENDED">{t('statuses.SUSPENDED')}</option>
        </SelectField>
        <SelectField
          id="admin-user-admin"
          label={t('admin')}
          value={state.admin}
          onChange={(event) => {
            const value = event.target.value;
            const admin: AdminFilter = value === 'admins' || value === 'members' ? value : 'all';
            navigate({ admin, page: 1 });
          }}
        >
          <option value="all">{t('adminAll')}</option>
          <option value="admins">{t('adminOnly')}</option>
          <option value="members">{t('adminNone')}</option>
        </SelectField>
        <Checkbox
          id="admin-user-demo"
          label={t('includeDemo')}
          checked={state.includeDemo}
          onChange={(event) => {
            navigate({ includeDemo: event.target.checked, page: 1 });
          }}
          className="md:pb-3"
        />
      </form>

      <LoadState
        resource={resource}
        onRetry={reload}
        loadingLabel={t('loading')}
        skeleton={<TableSkeleton rows={6} />}
      >
        {(data) => (
          <UserTable
            data={data}
            state={state}
            onSort={(sort) => {
              navigate({ ...nextUserSort(state, sort), page: 1 });
            }}
            onPage={(page) => {
              navigate({ page });
            }}
          />
        )}
      </LoadState>
    </div>
  );
}

/** Totales del encabezado: aparecen cuando llega la primera página (skeleton mientras). */
function UserCounts({ counts }: { counts: PlatformUserList['counts'] | null }) {
  const t = useTranslations('admin.users.counts');
  const f = useAdminFormat();
  const items = [
    { id: 'total', tone: 'text-foreground' },
    { id: 'active', tone: 'text-pass' },
    { id: 'suspended', tone: 'text-fail' },
    { id: 'platformAdmins', tone: 'text-amber-text' },
  ] as const;
  return (
    <dl
      data-tour="admin-user-counts"
      aria-busy={counts === null}
      className="grid grid-cols-1 gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-4"
    >
      {items.map((item) => (
        <div key={item.id} className="flex items-baseline justify-between gap-3 bg-panel px-5 py-4">
          <dt className="label-mono text-text-3">{t(item.id)}</dt>
          <dd
            className={`font-condensed text-3xl font-semibold leading-none tabular-nums ${item.tone}`}
          >
            {counts === null ? <Skeleton className="h-7 w-12" /> : f.int(counts[item.id])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function UserTable({
  data,
  state,
  onSort,
  onPage,
}: {
  data: PlatformUserList;
  state: UserListState;
  onSort: (sort: PlatformUserSort) => void;
  onPage: (page: number) => void;
}) {
  const t = useTranslations('admin.users');
  const header = (sort: PlatformUserSort, label: string, align: 'left' | 'right' = 'left') => (
    <SortHeader
      align={align}
      direction={state.sort === sort ? (state.order === 'asc' ? 'ascending' : 'descending') : null}
      actionLabel={t('sortBy', { column: label })}
      onSort={() => {
        onSort(sort);
      }}
    >
      {label}
    </SortHeader>
  );
  const plain = (label: string, className = '') => (
    <th
      scope="col"
      className={`label-mono whitespace-nowrap px-4 py-2.5 font-normal text-text-3 ${className}`}
    >
      {label}
    </th>
  );
  const filtered = state.q.trim() !== '' || state.status !== null || state.admin !== 'all';

  return (
    <div className="space-y-3">
      <div
        role="region"
        aria-label={t('tableCaption')}
        tabIndex={0}
        data-tour="admin-user-table"
        className="relative overflow-x-auto border border-border bg-panel"
      >
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">{t('tableCaption')}</caption>
          <thead>
            <tr className="border-b border-border bg-inset">
              {header('name', t('columns.name'))}
              {plain(t('columns.status'))}
              {plain(t('columns.orgs'))}
              {plain(t('columns.access'))}
              {header('lastActiveAt', t('columns.lastActive'), 'right')}
              {header('createdAt', t('columns.createdAt'), 'right')}
            </tr>
          </thead>
          <tbody>
            {data.items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center">
                  <p className="font-mono text-xs text-text-3">
                    <span aria-hidden className="text-amber-text">
                      &gt;{' '}
                    </span>
                    {filtered ? t('emptyFiltered') : t('empty')}
                  </p>
                </td>
              </tr>
            ) : (
              data.items.map((user) => <UserRow key={user.id} user={user} />)
            )}
          </tbody>
        </table>
      </div>
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={onPage}
        tour="admin-user-pagination"
        label={t('pagination')}
      />
    </div>
  );
}

function UserRow({ user }: { user: PlatformUserListItem }) {
  const t = useTranslations('admin.users');
  const tr = useTranslations('roles');
  const dates = useDateFormat();
  const status = userStatusView(user);
  const shown = user.memberships.slice(0, ORGS_INLINE);
  const more = user.memberships.length - shown.length;
  return (
    <tr className="border-b border-border align-top transition-colors duration-150 last:border-b-0 hover:bg-panel-raised focus-within:bg-panel-raised">
      <th scope="row" className="min-w-52 px-4 py-3 text-left font-normal">
        <Link
          href={`/admin/users/${encodeURIComponent(user.id)}`}
          className="block font-medium hover:text-amber-text"
        >
          {user.name}
        </Link>
        <span className="block break-all font-mono text-xs text-text-3">{user.email}</span>
      </th>
      <td className="px-4 py-3">
        <span className="flex flex-wrap gap-1.5">
          <StatusChip tone={status.tone} label={t(`statuses.${status.key}`)} />
          {user.isPlatformAdmin ? <Tag tone="amber">{t('adminTag')}</Tag> : null}
        </span>
      </td>
      <td className="px-4 py-3">
        {shown.length === 0 ? (
          <span className="font-mono text-xs text-text-3">{t('noOrgs')}</span>
        ) : (
          <ul className="space-y-1">
            {shown.map((m) => (
              <li key={m.organization.id} className="flex flex-wrap items-center gap-x-2 text-xs">
                <Link
                  href={`/admin/orgs/${encodeURIComponent(m.organization.id)}`}
                  className="hover:text-amber-text"
                >
                  {m.organization.name}
                </Link>
                <span className="font-mono text-text-3">
                  {tr(m.role)}
                  {m.organization.isDemo ? ` · ${t('demoTag')}` : ''}
                </span>
              </li>
            ))}
            {more > 0 ? (
              <li className="font-mono text-xs text-text-3">{t('moreOrgs', { n: more })}</li>
            ) : null}
          </ul>
        )}
      </td>
      <td className="px-4 py-3">
        <AuthMethods methods={user.authMethods} />
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-text-2">
        {user.lastActiveAt === null ? (
          <span className="text-text-3">{t('never')}</span>
        ) : (
          <time dateTime={user.lastActiveAt} title={dates.dateTime(user.lastActiveAt)}>
            {dates.relative(user.lastActiveAt)}
          </time>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-text-3">
        {dates.date(user.createdAt)}
      </td>
    </tr>
  );
}
