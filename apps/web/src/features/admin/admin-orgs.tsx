'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  orgStatusSchema,
  PLATFORM_SEARCH_MAX,
  type PlatformOrgList,
  type PlatformOrgListItem,
  type PlatformOrgSort,
} from '@hiremind/shared';
import {
  Button,
  Checkbox,
  PageHeader,
  SelectField,
  SortHeader,
  StatusChip,
  TextField,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState, TableSkeleton } from '@/features/shell/load-state';
import { useResource } from '@/features/shell/use-resource';
import {
  nextOrgSort,
  ORG_PAGE_SIZE,
  orgStateToSearch,
  parseOrgState,
  type OrgListState,
} from '@/lib/admin/org-query';
import { adminApi } from '@/lib/api/admin';
import { BUDGET_TONE, orgStatusView, useAdminFormat } from './format';
import { CreateOrgDialog } from './invite-dialogs';
import { Pagination } from './pagination';

const BASE = '/admin/orgs';
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Empresas de la plataforma: búsqueda, filtros, orden y paginación del lado del servidor. Todo el
 * estado vive en la URL (se puede compartir el enlace y el botón atrás funciona).
 */
export function AdminOrgs() {
  const t = useTranslations('admin.orgs');
  const router = useRouter();
  const searchParams = useSearchParams();
  const state = parseOrgState(searchParams);
  const search = orgStateToSearch(state);
  const [query, setQuery] = useState(state.q);
  // `?new=1` (paleta de comandos) abre el alta de empresa al entrar.
  const [creating, setCreating] = useState(searchParams.get('new') === '1');
  const lastPushed = useRef(state.q);

  const navigate = (patch: Partial<OrgListState>) => {
    router.replace(`${BASE}${orgStateToSearch({ ...state, ...patch })}`, { scroll: false });
  };

  // Búsqueda con espera: no se pide una página por cada tecla.
  useEffect(() => {
    if (query === lastPushed.current) return;
    const timer = setTimeout(() => {
      lastPushed.current = query;
      // Si ya se abrió una empresa (la transición aún no desmontó la lista), no se vuelve atrás.
      if (window.location.pathname.startsWith(`${BASE}/`)) return;
      router.replace(`${BASE}${orgStateToSearch({ ...state, q: query, page: 1 })}`, {
        scroll: false,
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
    // `state` se deriva de la URL en cada render; solo la búsqueda escrita dispara este efecto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, router]);

  const { state: resource, reload } = useResource(`admin:orgs:${search}`, (signal) =>
    adminApi.listOrgs(
      {
        q: state.q,
        status: state.status ?? undefined,
        includeDemo: state.includeDemo,
        sort: state.sort,
        order: state.order,
        page: state.page,
        pageSize: ORG_PAGE_SIZE,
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
            data-tour="admin-org-create"
            onClick={() => {
              setCreating(true);
            }}
          >
            + {t('create')}
          </Button>
        }
      />
      <CreateOrgDialog
        open={creating}
        onClose={() => {
          setCreating(false);
          if (searchParams.get('new') === '1')
            router.replace(`${BASE}${search}`, { scroll: false });
        }}
        onDone={(detail) => {
          setCreating(false);
          router.push(`/admin/orgs/${encodeURIComponent(detail.organization.id)}?created=1`);
        }}
      />

      <form
        role="search"
        aria-label={t('filters')}
        data-tour="admin-org-filters"
        className="grid grid-cols-1 gap-4 border border-border bg-panel p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] md:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          lastPushed.current = query;
          navigate({ q: query, page: 1 });
        }}
      >
        <TextField
          id="admin-org-search"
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
          id="admin-org-status"
          label={t('status')}
          value={state.status ?? ''}
          onChange={(event) => {
            const parsed = orgStatusSchema.safeParse(event.target.value);
            navigate({ status: parsed.success ? parsed.data : null, page: 1 });
          }}
        >
          <option value="">{t('statusAll')}</option>
          <option value="ACTIVE">{t('statuses.ACTIVE')}</option>
          <option value="SUSPENDED">{t('statuses.SUSPENDED')}</option>
        </SelectField>
        <Checkbox
          id="admin-org-demo"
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
          <OrgTable
            data={data}
            state={state}
            onSort={(sort) => {
              navigate({ ...nextOrgSort(state, sort), page: 1 });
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

function OrgTable({
  data,
  state,
  onSort,
  onPage,
}: {
  data: PlatformOrgList;
  state: OrgListState;
  onSort: (sort: PlatformOrgSort) => void;
  onPage: (page: number) => void;
}) {
  const t = useTranslations('admin.orgs');
  const header = (sort: PlatformOrgSort, label: string, align: 'left' | 'right' = 'left') => (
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

  return (
    <div className="space-y-3">
      <div
        role="region"
        aria-label={t('tableCaption')}
        tabIndex={0}
        data-tour="admin-org-table"
        className="relative overflow-x-auto border border-border bg-panel"
      >
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">{t('tableCaption')}</caption>
          <thead>
            <tr className="border-b border-border bg-inset">
              {header('name', t('columns.name'))}
              {plain(t('columns.status'))}
              {plain(t('columns.members'), 'text-right')}
              {header('interviews', t('columns.interviews'), 'right')}
              {header('aiCost', t('columns.aiCost'), 'right')}
              {header('createdAt', t('columns.createdAt'), 'right')}
            </tr>
          </thead>
          <tbody>
            {data.items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-text-3">
                  {t('empty')}
                </td>
              </tr>
            ) : (
              data.items.map((org) => <OrgRow key={org.id} org={org} />)
            )}
          </tbody>
        </table>
      </div>
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={onPage}
        tour="admin-org-pagination"
        label={t('pagination')}
      />
    </div>
  );
}

function OrgRow({ org }: { org: PlatformOrgListItem }) {
  const t = useTranslations('admin.orgs');
  const tb = useTranslations('admin.budget.states');
  const f = useAdminFormat();
  const dates = useDateFormat();
  const status = orgStatusView(org);
  return (
    <tr className="border-b border-border transition-colors duration-150 last:border-b-0 hover:bg-panel-raised focus-within:bg-panel-raised">
      <th scope="row" className="px-4 py-3 text-left font-normal">
        <Link
          href={`/admin/orgs/${encodeURIComponent(org.id)}`}
          className="block font-medium hover:text-amber-text"
        >
          {org.name}
        </Link>
        <span className="block font-mono text-xs text-text-3">{org.slug}</span>
      </th>
      <td className="px-4 py-3">
        <StatusChip tone={status.tone} label={t(`statuses.${status.key}`)} />
      </td>
      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
        {t('membersJobs', { members: org.members, jobs: org.jobs })}
      </td>
      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
        <span className="block">{f.int(org.interviews)}</span>
        <span
          className={
            org.interviewsToday >= org.quotas.effective.interviewsPerDay
              ? 'block text-fail'
              : 'block text-text-3'
          }
        >
          {t('today', {
            n: org.interviewsToday,
            quota: org.quotas.effective.interviewsPerDay,
          })}
        </span>
      </td>
      <td className="px-4 py-3 text-right">
        <span className="block font-mono text-xs tabular-nums">
          {f.usd(org.aiThisMonth.costUsd)}
        </span>
        <span className="mt-1 inline-block">
          <StatusChip tone={BUDGET_TONE[org.budget.state]} label={tb(org.budget.state)} />
        </span>
      </td>
      <td className="px-4 py-3 text-right font-mono text-xs text-text-3">
        {dates.date(org.createdAt)}
      </td>
    </tr>
  );
}
