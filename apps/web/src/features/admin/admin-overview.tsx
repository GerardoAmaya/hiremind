'use client';

import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import type { BudgetStatus, PlatformOverview } from '@hiremind/shared';
import {
  CHART_TONE_ORDER,
  Notice,
  PageHeader,
  SegmentedMeter,
  Skeleton,
  StackedBarChart,
  StatusChip,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useResource } from '@/features/shell/use-resource';
import { buildCostChart } from '@/lib/admin/chart';
import { adminApi } from '@/lib/api/admin';
import { BUDGET_METER_TONE, BUDGET_TONE, useAdminFormat } from './format';
import { AiUsageTable } from './usage-table';

/** Resumen de la plataforma: totales, tope global de IA, costo por día y por proveedor, voz. */
export function AdminOverview() {
  const t = useTranslations('admin.overview');
  const { state, reload } = useResource('admin:overview', (signal) => adminApi.overview(signal));
  return (
    <div className="space-y-10">
      <PageHeader eyebrow={t('eyebrow')} title={t('title')} lede={t('lede')} />
      <LoadState
        resource={state}
        onRetry={reload}
        loadingLabel={t('loading')}
        skeleton={
          <div className="space-y-4">
            <Skeleton className="h-28" />
            <Skeleton className="h-64" />
          </div>
        }
      >
        {(data) => <OverviewBody data={data} />}
      </LoadState>
    </div>
  );
}

function OverviewBody({ data }: { data: PlatformOverview }) {
  const t = useTranslations('admin.overview');
  const f = useAdminFormat();
  const dates = useDateFormat();
  const totals = data.totals;
  const stats = [
    {
      id: 'organizations',
      value: totals.organizations,
      detail: t('totals.activeOf', { n: totals.activeOrganizations }),
    },
    { id: 'suspended', value: totals.suspendedOrganizations, detail: t('totals.suspendedDetail') },
    { id: 'demos', value: totals.demoOrganizations, detail: t('totals.demosDetail') },
    { id: 'users', value: totals.users, detail: t('totals.usersDetail') },
    { id: 'jobs', value: totals.jobs, detail: t('totals.jobsDetail') },
    {
      id: 'interviews',
      value: totals.interviews,
      detail: t('totals.today', { n: totals.interviewsToday }),
    },
  ] as const;

  return (
    <div className="space-y-10">
      <p className="font-mono text-xs text-text-3">
        {t('generatedAt', { at: dates.dateTime(data.generatedAt) })}
      </p>

      {data.orgsOverBudgetWarning > 0 ? (
        <Notice tone="warn">
          {t('overBudget', { n: data.orgsOverBudgetWarning })}{' '}
          <Link href="/admin/orgs?sort=aiCost&order=desc" className="text-amber-text underline">
            {t('overBudgetCta')}
          </Link>
        </Notice>
      ) : null}

      <dl
        data-tour="admin-totals"
        className="grid grid-cols-2 gap-px border border-border bg-border md:grid-cols-3 xl:grid-cols-6"
      >
        {stats.map((s) => (
          <div key={s.id} className="bg-panel p-5">
            <dt className="label-mono text-text-3">{t(`totals.${s.id}`)}</dt>
            <dd className="mt-3 space-y-1">
              <span className="block font-condensed text-4xl font-semibold leading-none tabular-nums">
                {f.int(s.value)}
              </span>
              <span className="block font-mono text-xs text-text-3">{s.detail}</span>
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <BudgetPanel budget={data.platformBudget} />
        <section aria-labelledby="admin-voice" className="border border-border bg-panel p-5">
          <h2 id="admin-voice" className="label-mono text-text-3">
            {t('voice.title')}
          </h2>
          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Metric label={t('voice.sessions')} value={f.int(data.voiceThisMonth.sessions)} />
            <Metric label={t('voice.minutes')} value={f.minutes(data.voiceThisMonth.minutes)} />
            <Metric label={t('voice.p50')} value={f.ms(data.voiceThisMonth.latencyP50Ms)} />
            <Metric label={t('voice.p95')} value={f.ms(data.voiceThisMonth.latencyP95Ms)} />
          </dl>
        </section>
      </div>

      <CostChart data={data} />
      <p>
        <Link href="/admin/ai-spend" className="font-mono text-sm text-amber-text hover:underline">
          {t('spendLink')} →
        </Link>
      </p>

      <section aria-labelledby="admin-providers" data-tour="admin-providers" className="space-y-3">
        <h2 id="admin-providers" className="label-mono text-text-3">
          {t('providers.title')}
        </h2>
        <AiUsageTable
          caption={t('providers.caption')}
          firstHeader={t('providers.provider')}
          rows={data.aiCostByProvider.map((p) => ({ ...p, key: p.provider, label: p.provider }))}
        />
        <p className="font-mono text-xs text-text-3">
          {t('providers.total', {
            calls: f.int(data.aiThisMonth.calls),
            cost: f.usd(data.aiThisMonth.costUsd),
          })}
        </p>
      </section>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-mono text-xs text-text-3">{label}</dt>
      <dd className="font-condensed text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

export function BudgetPanel({
  budget,
  tour = 'admin-budget',
}: {
  budget: BudgetStatus;
  tour?: string;
}) {
  const t = useTranslations('admin.budget');
  const f = useAdminFormat();
  return (
    <section
      aria-labelledby={`${tour}-title`}
      data-tour={tour}
      className="space-y-4 border border-border bg-panel p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`${tour}-title`} className="label-mono text-text-3">
          {t('title')}
        </h2>
        <StatusChip tone={BUDGET_TONE[budget.state]} label={t(`states.${budget.state}`)} />
      </div>
      <p className="font-condensed text-3xl font-semibold tabular-nums">
        {f.usd(budget.spentUsd)}{' '}
        <span className="font-mono text-sm font-normal text-text-3">/ {f.usd(budget.capUsd)}</span>
      </p>
      <SegmentedMeter
        value={budget.ratio}
        segments={20}
        tone={BUDGET_METER_TONE[budget.state]}
        label={t('meter', { percent: f.percent(budget.ratio) })}
      />
      <p className="font-mono text-xs text-text-3">
        {t('detail', { percent: f.percent(budget.ratio) })}
      </p>
    </section>
  );
}

function CostChart({ data }: { data: PlatformOverview }) {
  const t = useTranslations('admin.overview.chart');
  const format = useFormatter();
  const f = useAdminFormat();
  const chart = buildCostChart(data.aiCostByDay, data.generatedAt);
  const dayLabel = (day: string) =>
    format.dateTime(new Date(`${day}T00:00:00Z`), { day: '2-digit', month: 'short' });
  return (
    <section aria-labelledby="admin-cost-chart" data-tour="admin-cost-chart" className="space-y-3">
      <h2 id="admin-cost-chart" className="label-mono text-text-3">
        {t('title', { days: chart.days.length })}
      </h2>
      <div className="border border-border bg-panel p-5">
        <StackedBarChart
          categories={chart.days.map((d) => ({ id: d, label: dayLabel(d) }))}
          series={chart.providers.map((p, i) => ({
            id: p,
            label: p,
            tone: CHART_TONE_ORDER[i % CHART_TONE_ORDER.length] ?? 'muted',
          }))}
          values={chart.values}
          formatValue={f.usd}
          summary={t('summary', {
            days: chart.days.length,
            total: f.usd(chart.total),
            providers: chart.providers.join(', ') || t('noProviders'),
          })}
          tableCaption={t('tableCaption')}
          categoryHeader={t('day')}
          totalHeader={t('total')}
          showTableLabel={t('showTable')}
          hideTableLabel={t('hideTable')}
          emptyText={t('empty')}
          tablePageSize={10}
          tablePager={{
            label: t('tablePagerLabel'),
            prev: t('prev'),
            next: t('next'),
            status: (page, pages) => t('pageStatus', { page, pages }),
          }}
        />
      </div>
    </section>
  );
}
