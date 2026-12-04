'use client';

import { useTranslations } from 'next-intl';
import type { AiUsage } from '@hiremind/shared';
import { DataTable, type DataColumn } from '@hiremind/ui';
import { useAdminFormat } from './format';

type UsageRow = AiUsage & { readonly key: string; readonly label: string; readonly sub?: string };

/** Tabla de consumo de IA (por proveedor o por modelo): solo agregados numéricos. */
export function AiUsageTable({
  rows,
  caption,
  firstHeader,
}: {
  rows: readonly UsageRow[];
  caption: string;
  firstHeader: string;
}) {
  const t = useTranslations('admin.usage');
  const f = useAdminFormat();
  const num = 'text-right';
  const columns: DataColumn<UsageRow>[] = [
    {
      id: 'name',
      header: firstHeader,
      rowHeader: true,
      cell: (row) => (
        <span className="block">
          <span className="block font-medium">{row.label}</span>
          {row.sub ? <span className="block font-mono text-xs text-text-3">{row.sub}</span> : null}
        </span>
      ),
    },
    { id: 'calls', header: t('calls'), className: num, cell: (r) => f.int(r.calls) },
    {
      id: 'failed',
      header: t('failed'),
      className: num,
      cell: (r) => (
        <span className={r.failedCalls > 0 ? 'text-fail' : undefined}>{f.int(r.failedCalls)}</span>
      ),
    },
    {
      id: 'tokens',
      header: t('tokens'),
      className: `${num} hidden md:table-cell`,
      cell: (r) => `${f.compact(r.inputTokens)} / ${f.compact(r.outputTokens)}`,
    },
    { id: 'cost', header: t('cost'), className: num, cell: (r) => f.usd(r.costUsd) },
    { id: 'p50', header: t('p50'), className: num, cell: (r) => f.ms(r.latencyP50Ms) },
    { id: 'p95', header: t('p95'), className: num, cell: (r) => f.ms(r.latencyP95Ms) },
  ];
  return (
    <DataTable<UsageRow>
      caption={caption}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.key}
      empty={t('empty')}
    />
  );
}
