'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { platformAuditActionSchema } from '@hiremind/shared';
import { Button, PageHeader, SelectField } from '@hiremind/ui';
import { LoadState, TableSkeleton } from '@/features/shell/load-state';
import { useResource } from '@/features/shell/use-resource';
import { auditStateToSearch, parseAuditState, type AuditState } from '@/lib/admin/org-query';
import { adminApi } from '@/lib/api/admin';
import { actionKey, AuditEntries } from './audit-entries';
import { Pagination } from './pagination';

const BASE = '/admin/audit';
const PAGE_SIZE = 20;

/** Bitácora de la plataforma: filtros por empresa (desde el detalle) y por acción, paginada. */
export function AdminAudit() {
  const t = useTranslations('admin.audit');
  const router = useRouter();
  const searchParams = useSearchParams();
  const state = parseAuditState(searchParams);
  const search = auditStateToSearch(state);

  const navigate = (patch: Partial<AuditState>) => {
    router.replace(`${BASE}${auditStateToSearch({ ...state, ...patch })}`, { scroll: false });
  };

  const { state: resource, reload } = useResource(`admin:audit:${search}`, (signal) =>
    adminApi.audit(
      {
        orgId: state.orgId ?? undefined,
        userId: state.userId ?? undefined,
        action: state.action ?? undefined,
        page: state.page,
        pageSize: PAGE_SIZE,
      },
      signal,
    ),
  );

  const orgName =
    resource.status === 'ready' && state.orgId
      ? resource.data.items.find((e) => e.organization?.id === state.orgId)?.organization?.name
      : undefined;
  const userName =
    resource.status === 'ready' && state.userId
      ? resource.data.items.find((e) => e.targetUser?.id === state.userId)?.targetUser?.name
      : undefined;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={t('eyebrow')} title={t('title')} lede={t('lede')} />

      <div
        data-tour="admin-audit-filters"
        className="flex flex-wrap items-end gap-4 border border-border bg-panel p-4"
      >
        <SelectField
          id="admin-audit-action"
          label={t('action')}
          value={state.action ?? ''}
          className="min-w-64"
          onChange={(event) => {
            const parsed = platformAuditActionSchema.safeParse(event.target.value);
            navigate({ action: parsed.success ? parsed.data : null, page: 1 });
          }}
        >
          <option value="">{t('actionAll')}</option>
          {platformAuditActionSchema.options.map((action) => (
            <option key={action} value={action}>
              {t(`actions.${actionKey(action)}`)}
            </option>
          ))}
        </SelectField>
        {state.orgId ? (
          <div className="flex items-center gap-3 pb-2">
            <span className="font-mono text-xs text-text-2">
              {t('orgFilter', { name: orgName ?? state.orgId.slice(0, 8) })}
            </span>
            <Link
              href={`/admin/orgs/${encodeURIComponent(state.orgId)}`}
              className="font-mono text-xs text-amber-text hover:underline"
            >
              {t('openOrg')}
            </Link>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                navigate({ orgId: null, page: 1 });
              }}
            >
              {t('clearOrg')}
            </Button>
          </div>
        ) : null}
        {state.userId ? (
          <div className="flex flex-wrap items-center gap-3 pb-2">
            <span className="font-mono text-xs text-text-2">
              {t('userFilter', { name: userName ?? state.userId.slice(0, 8) })}
            </span>
            <Link
              href={`/admin/users/${encodeURIComponent(state.userId)}`}
              className="font-mono text-xs text-amber-text hover:underline"
            >
              {t('openUser')}
            </Link>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                navigate({ userId: null, page: 1 });
              }}
            >
              {t('clearUser')}
            </Button>
          </div>
        ) : null}
      </div>

      <LoadState
        resource={resource}
        onRetry={reload}
        loadingLabel={t('loading')}
        skeleton={<TableSkeleton rows={6} />}
      >
        {(data) => (
          <div className="space-y-3">
            <AuditEntries
              entries={data.items}
              showOrg
              empty={t('empty')}
              tour="admin-audit-table"
            />
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              label={t('pagination')}
              onPage={(page) => {
                navigate({ page });
              }}
            />
          </div>
        )}
      </LoadState>
    </div>
  );
}
