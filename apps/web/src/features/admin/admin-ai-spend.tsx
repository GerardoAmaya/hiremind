'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  aiSpendMonths,
  type PlatformAiSpend,
  type PlatformAiSpendGroupBy,
  type PlatformAiSpendItem,
} from '@hiremind/shared';
import {
  Button,
  CellBar,
  DataTable,
  Notice,
  PageHeader,
  SegmentedControl,
  SelectField,
  Skeleton,
  StatusChip,
  type DataColumn,
} from '@hiremind/ui';
import { LoadState, TableSkeleton } from '@/features/shell/load-state';
import { useResource } from '@/features/shell/use-resource';
import {
  parseSpendState,
  SPEND_PAGE_SIZE,
  spendApiQuery,
  spendStateToSearch,
  type SpendState,
} from '@/lib/admin/spend-query';
import { adminApi } from '@/lib/api/admin';
import { useAdminFormat } from './format';
import { Pagination } from './pagination';

const PLATFORM_GROUPS: readonly PlatformAiSpendGroupBy[] = ['task', 'org', 'job', 'interview'];
const ORG_GROUPS: readonly PlatformAiSpendGroupBy[] = ['task', 'job', 'interview'];
/** `platform`: todas las empresas (super admin). `org`: solo la empresa del OWNER. */
export type SpendScope = 'platform' | 'org';

export interface AiSpendPanelProps {
  readonly scope: SpendScope;
  /** Ruta de la página (el estado se escribe en su query). */
  readonly base: string;
  /** Clave de caché y carga: la query ya viene serializada con `spendApiQuery`. */
  readonly cacheKey: string;
  readonly load: (query: string, signal: AbortSignal) => Promise<PlatformAiSpend>;
}
/** Celdas de la barra de participación en el costo total. */
const SHARE_CELLS = 10;

/**
 * Gasto de IA de la plataforma: por tarea, empresa, vacante o entrevista, de un mes. Todo el
 * estado vive en la URL (compartible) y la tabla se pagina en el servidor. Solo agregados: nunca
 * nombres de candidatos.
 */
export function AdminAiSpend() {
  return (
    <AiSpendPanel
      scope="platform"
      base="/admin/ai-spend"
      cacheKey="admin:ai-spend"
      load={(query, signal) => adminApi.aiSpend(query, signal)}
    />
  );
}

/** La misma vista para la plataforma y para el OWNER de una empresa (sin la dimensión empresa). */
export function AiSpendPanel({ scope, base, cacheKey, load }: AiSpendPanelProps) {
  const t = useTranslations('admin.aiSpend');
  const router = useRouter();
  const searchParams = useSearchParams();
  const groups = scope === 'org' ? ORG_GROUPS : PLATFORM_GROUPS;
  const parsed = parseSpendState(searchParams);
  // En una empresa no existe agrupar ni filtrar por empresa: lo que venga en la URL se descarta.
  const state: SpendState =
    scope === 'org'
      ? {
          ...parsed,
          orgId: null,
          groupBy: groups.includes(parsed.groupBy) ? parsed.groupBy : 'task',
        }
      : parsed;
  const query = spendApiQuery(state);
  const navigate = (patch: Partial<SpendState>) => {
    router.replace(`${base}${spendStateToSearch({ ...state, page: 1, ...patch })}`, {
      scroll: false,
    });
  };
  const { state: resource, reload } = useResource(`${cacheKey}:${query}`, (signal) =>
    load(query, signal),
  );
  const months = aiSpendMonths(new Date());
  const month = state.month ?? months[0] ?? '';

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t(scope === 'org' ? 'orgEyebrow' : 'eyebrow')}
        title={t('title')}
        lede={t(scope === 'org' ? 'orgLede' : 'lede')}
      />

      <div className="flex flex-wrap items-end gap-x-6 gap-y-4 border border-border bg-panel p-4">
        <SegmentedControl
          name="ai-spend-group"
          legend={t('groupBy.legend')}
          size="sm"
          orientation="grid"
          value={state.groupBy}
          onChange={(groupBy) => {
            navigate({ groupBy });
          }}
          options={groups.map((value) => ({ value, label: t(`groupBy.${value}`) }))}
        />
        <SelectField
          id="ai-spend-month"
          label={t('month')}
          value={month}
          onChange={(event) => {
            const picked = event.target.value;
            navigate({ month: picked === months[0] ? null : picked });
          }}
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </SelectField>
        {state.orgId !== null ? (
          <div className="flex items-center gap-3 pb-1">
            <StatusChip tone="candidate" label={t('orgFilter')} />
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                navigate({ orgId: null });
              }}
            >
              {t('clearOrg')}
            </Button>
          </div>
        ) : null}
      </div>

      {resource.status === 'error' && resource.code === 'not_found' ? (
        // La web puede desplegarse antes que la API: un 404 aquí es "todavía no disponible".
        <Notice tone="info">{t('unavailable')}</Notice>
      ) : (
        <LoadState
          resource={resource}
          onRetry={reload}
          loadingLabel={t('loading')}
          skeleton={
            <div className="space-y-4">
              <Skeleton className="h-24" />
              <TableSkeleton rows={6} />
            </div>
          }
        >
          {(data) => (
            <SpendBody
              scope={scope}
              data={data}
              onPage={(page) => {
                navigate({ page });
              }}
            />
          )}
        </LoadState>
      )}
    </div>
  );
}

function SpendBody({
  scope,
  data,
  onPage,
}: {
  scope: SpendScope;
  data: PlatformAiSpend;
  onPage: (page: number) => void;
}) {
  const t = useTranslations('admin.aiSpend');
  const f = useAdminFormat();
  const totals = data.totals;
  const stats = [
    { id: 'cost', value: f.usd(totals.costUsd), detail: data.period },
    {
      id: 'calls',
      value: f.int(totals.calls),
      detail: t('totals.failedDetail', { n: totals.failedCalls }),
    },
    {
      id: 'tokens',
      value: `${f.compact(totals.inputTokens)} / ${f.compact(totals.outputTokens)}`,
      detail: t('totals.tokensDetail'),
    },
    {
      id: 'average',
      value: totals.avgCostPerInterviewUsd === null ? '—' : f.usd(totals.avgCostPerInterviewUsd),
      detail: t('totals.averageDetail', { n: totals.interviewsWithSpend }),
    },
  ] as const;
  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-px border border-border bg-border lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.id} className="bg-panel p-5">
            <dt className="label-mono text-text-3">{t(`totals.${s.id}`)}</dt>
            <dd className="mt-3 space-y-1">
              <span className="block font-condensed text-3xl font-semibold leading-none tabular-nums">
                {s.value}
              </span>
              <span className="block font-mono text-xs text-text-3">{s.detail}</span>
            </dd>
          </div>
        ))}
      </dl>
      <div className="space-y-3">
        <SpendTable scope={scope} data={data} />
        <Pagination
          page={data.page}
          pageSize={data.pageSize || SPEND_PAGE_SIZE}
          total={data.total}
          onPage={onPage}
          label={t('pagination')}
        />
      </div>
    </div>
  );
}

function SpendTable({ scope, data }: { scope: SpendScope; data: PlatformAiSpend }) {
  const t = useTranslations('admin.aiSpend');
  const f = useAdminFormat();
  const num = 'text-right';
  const columns: DataColumn<PlatformAiSpendItem>[] = [
    {
      id: 'name',
      header: t(`columns.${data.groupBy}`),
      rowHeader: true,
      cell: (row) => <RowName scope={scope} groupBy={data.groupBy} row={row} />,
    },
    { id: 'calls', header: t('columns.calls'), className: num, cell: (r) => f.int(r.calls) },
    {
      id: 'failed',
      header: t('columns.failed'),
      className: `${num} hidden sm:table-cell`,
      cell: (r) => (
        <span className={r.failedCalls > 0 ? 'text-fail' : undefined}>{f.int(r.failedCalls)}</span>
      ),
    },
    {
      id: 'tokens',
      header: t('columns.tokens'),
      className: `${num} hidden md:table-cell`,
      cell: (r) => `${f.compact(r.inputTokens)} / ${f.compact(r.outputTokens)}`,
    },
    { id: 'cost', header: t('columns.cost'), className: num, cell: (r) => f.usd(r.costUsd) },
    {
      id: 'share',
      header: t('columns.share'),
      className: 'w-40',
      cell: (r) => (
        <span className="flex items-center gap-2">
          <CellBar filled={r.share * SHARE_CELLS} cells={SHARE_CELLS} className="w-20" />
          <span className="font-mono text-xs tabular-nums text-text-2">{f.percent(r.share)}</span>
        </span>
      ),
    },
  ];
  return (
    <DataTable<PlatformAiSpendItem>
      caption={t('tableCaption', { group: t(`groupBy.${data.groupBy}`), period: data.period })}
      columns={columns}
      rows={data.items}
      rowKey={(r) => r.key ?? 'unattributed'}
      empty={t('empty')}
    />
  );
}

function RowName({
  scope,
  groupBy,
  row,
}: {
  scope: SpendScope;
  groupBy: PlatformAiSpendGroupBy;
  row: PlatformAiSpendItem;
}) {
  const t = useTranslations('admin.aiSpend');
  const ts = useTranslations('admin.aiSpend.interviewStatuses');
  // Las claves de tarea vienen de la API (pueden ser nuevas): next-intl solo tipa claves literales.
  const tt = useTranslations('admin.aiSpend.tasks') as unknown as ((key: string) => string) & {
    has: (key: string) => boolean;
  };
  const sub = 'block font-mono text-xs text-text-3';
  if (row.unattributed) {
    return (
      <span className="block">
        <span className="block font-medium">{t(`unattributed.${groupBy}`)}</span>
        <span className={sub}>{t('unattributedHint')}</span>
      </span>
    );
  }
  if (groupBy === 'task') {
    // Tarea desconocida (la API puede traer una nueva): se muestra la clave tal cual.
    const key = row.key ?? '';
    return (
      <span className="block">
        <span className="block font-medium">{tt.has(key) ? tt(key) : key}</span>
        <span className={sub}>{key}</span>
      </span>
    );
  }
  if (groupBy === 'org') {
    return (
      <span className="block">
        {row.orgId !== null && row.label !== null ? (
          <Link
            href={`/admin/orgs/${encodeURIComponent(row.orgId)}`}
            className="block font-medium hover:text-amber-text"
          >
            {row.label}
          </Link>
        ) : (
          <span className="block font-medium">{t('deletedOrg')}</span>
        )}
      </span>
    );
  }
  if (groupBy === 'job') {
    return (
      <span className="block">
        <span className="block font-medium">{row.deleted ? t('deletedJob') : row.label}</span>
        {scope === 'platform' ? (
          <span className={sub}>{row.secondaryLabel ?? t('none')}</span>
        ) : null}
      </span>
    );
  }
  return (
    <span className="block">
      {scope === 'org' && row.key !== null && !row.deleted ? (
        <Link
          href={`/app/interviews/${encodeURIComponent(row.key)}`}
          className="block font-mono font-medium hover:text-amber-text"
        >
          {row.label}
        </Link>
      ) : (
        <span className="block font-mono font-medium">{row.label}</span>
      )}
      <span className={sub}>
        {[row.secondaryLabel, scope === 'platform' ? row.orgName : null]
          .filter(Boolean)
          .join(' · ') || t('none')}
      </span>
      {row.deleted ? (
        <span className={sub}>{t('deletedInterview')}</span>
      ) : row.status !== null ? (
        <span className={sub}>{ts.has(row.status) ? ts(row.status) : row.status}</span>
      ) : null}
    </span>
  );
}
