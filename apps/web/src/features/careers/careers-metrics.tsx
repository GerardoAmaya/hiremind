'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import {
  CAREERS_METRICS_RANGES,
  conversionRate,
  type CareersMetrics,
  type CareersMetricsRange,
  type CareersMetricsTotals,
} from '@hiremind/shared';
import {
  buttonVariants,
  cn,
  FunnelBars,
  Icon,
  Notice,
  PageHeader,
  SegmentedControl,
  Skeleton,
  StackedBarChart,
} from '@hiremind/ui';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { careersApi } from '@/lib/api/careers';

/** ?days de la URL en lista blanca (7, 30 o 90; por defecto 30). */
export function parseMetricsRange(value: string | null): CareersMetricsRange {
  const found = CAREERS_METRICS_RANGES.find((range) => String(range) === value);
  return found ?? 30;
}

/** Variación contra la ventana anterior, en porcentaje entero (null sin base). */
export function deltaPercent(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

type Kpi = keyof CareersMetricsTotals;
const KPIS: readonly Kpi[] = [
  'companyViews',
  'views',
  'applyStarts',
  'submissions',
  'confirmations',
];

/**
 * Métricas de la página de empleos (OWNER y RECRUITER): totales de 7/30/90 días con la variación
 * contra la ventana anterior, tráfico diario, embudo (visitas → empezaron → enviadas →
 * confirmadas) y la tabla por vacante. Analítica de primera parte: sin cookies ni terceros.
 */
export function CareersMetricsView() {
  const t = useTranslations('careersMetrics');
  const session = useSession();
  const orgId = session.organization.id;
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const days = parseMetricsRange(search.get('days'));
  const { state, reload } = useResource(`careers-metrics:${orgId}:${String(days)}`, (signal) =>
    careersApi.metrics(orgId, days, signal),
  );

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Link href="/app/applications" className={buttonVariants({ variant: 'ghost' })}>
            ← {t('back')}
          </Link>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SegmentedControl<string>
          name="careers-metrics-range"
          legend={t('range')}
          hideLegend
          size="sm"
          options={CAREERS_METRICS_RANGES.map((range) => ({
            value: String(range),
            label: t('days', { count: range }),
          }))}
          value={String(days)}
          onChange={(value) => {
            const next = parseMetricsRange(value);
            router.replace(next === 30 ? pathname : `${pathname}?days=${String(next)}`, {
              scroll: false,
            });
          }}
        />
        <p className="flex items-center gap-2 text-xs text-text-3">
          <Icon name="shield" size={14} />
          {t('privacy')}
        </p>
      </div>
      <LoadState
        resource={state}
        onRetry={reload}
        loadingLabel={t('loading')}
        skeleton={
          <div className="space-y-6">
            <Skeleton className="h-28" />
            <Skeleton className="h-64" />
            <Skeleton className="h-48" />
          </div>
        }
      >
        {(metrics) => <MetricsBody metrics={metrics} />}
      </LoadState>
    </div>
  );
}

function MetricsBody({ metrics }: { metrics: CareersMetrics }) {
  const t = useTranslations('careersMetrics');
  const format = useFormatter();
  const number = (value: number) => format.number(value);
  const percent = (value: number | null) => (value === null ? '—' : `${String(value)} %`);
  const { totals, previous } = metrics;
  const empty = KPIS.every((kpi) => totals[kpi] === 0);
  const dayLabel = (day: string) =>
    format.dateTime(new Date(`${day}T00:00:00.000Z`), { day: '2-digit', month: 'short' });

  return (
    <div className="space-y-10">
      {empty ? <Notice tone="info">{t('empty')}</Notice> : null}

      <section aria-labelledby="metrics-totals">
        <h2 id="metrics-totals" className="sr-only">
          {t('totals')}
        </h2>
        <dl className="grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-5">
          {KPIS.map((kpi, index) => {
            const delta = deltaPercent(totals[kpi], previous[kpi]);
            return (
              <div
                key={kpi}
                className={cn('space-y-2 bg-panel p-4 sm:p-5', index === 0 && 'max-sm:col-span-2')}
              >
                <dt className="label-mono text-text-3">{t(`kpi.${kpi}`)}</dt>
                <dd className="font-condensed text-4xl font-semibold tabular-nums leading-none">
                  {number(totals[kpi])}
                </dd>
                <dd className="font-mono text-xs tabular-nums text-text-3">
                  {delta === null ? (
                    t('noPrevious')
                  ) : (
                    <span className={delta >= 0 ? 'text-pass' : 'text-fail'}>
                      <span aria-hidden>{delta >= 0 ? '▲' : '▼'}</span>{' '}
                      {t('delta', {
                        value: Math.abs(delta),
                        direction: delta >= 0 ? 'up' : 'down',
                      })}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="metrics-traffic" className="space-y-4">
          <h2 id="metrics-traffic" className="label-mono text-text-3">
            {t('traffic')}
          </h2>
          <StackedBarChart
            categories={metrics.series.map((point) => ({
              id: point.day,
              label: dayLabel(point.day),
            }))}
            series={[
              { id: 'views', label: t('kpi.views'), tone: 'amber' },
              { id: 'companyViews', label: t('kpi.companyViews'), tone: 'muted' },
            ]}
            values={Object.fromEntries(
              metrics.series.map((point) => [
                point.day,
                { views: point.views, companyViews: point.companyViews },
              ]),
            )}
            formatValue={number}
            summary={t('trafficSummary', {
              days: metrics.days,
              views: totals.views,
              companyViews: totals.companyViews,
            })}
            tableCaption={t('traffic')}
            categoryHeader={t('day')}
            totalHeader={t('total')}
            showTableLabel={t('showTable')}
            hideTableLabel={t('hideTable')}
            emptyText={t('noTraffic')}
          />
        </section>

        <section aria-labelledby="metrics-funnel" className="space-y-4">
          <h2 id="metrics-funnel" className="label-mono text-text-3">
            {t('funnel')}
          </h2>
          <FunnelBars
            label={t('funnel')}
            formatValue={number}
            stages={[
              { id: 'views', label: t('kpi.views'), value: totals.views },
              {
                id: 'applyStarts',
                label: t('kpi.applyStarts'),
                value: totals.applyStarts,
                rate: percent(conversionRate(totals.applyStarts, totals.views)),
              },
              {
                id: 'submissions',
                label: t('kpi.submissions'),
                value: totals.submissions,
                rate: percent(conversionRate(totals.submissions, totals.applyStarts)),
              },
              {
                id: 'confirmations',
                label: t('kpi.confirmations'),
                value: totals.confirmations,
                rate: percent(conversionRate(totals.confirmations, totals.submissions)),
              },
            ]}
          />
          <p className="text-xs text-text-3">{t('funnelNote')}</p>
        </section>
      </div>

      <section aria-labelledby="metrics-jobs" className="space-y-4">
        <h2 id="metrics-jobs" className="label-mono text-text-3">
          {t('byJob')}
        </h2>
        {metrics.jobs.length === 0 ? (
          <p className="border border-dashed border-border px-4 py-8 text-sm text-text-3">
            {t('noJobs')}
          </p>
        ) : (
          <div className="overflow-x-auto border border-border">
            <table className="w-full min-w-[44rem] text-sm">
              <caption className="sr-only">{t('byJobCaption', { days: metrics.days })}</caption>
              <thead className="bg-inset text-left">
                <tr>
                  <th scope="col" className="label-mono px-4 py-3 font-normal text-text-3">
                    {t('job')}
                  </th>
                  {(['views', 'applyStarts', 'submissions', 'confirmations'] as const).map(
                    (kpi) => (
                      <th
                        key={kpi}
                        scope="col"
                        className="label-mono px-4 py-3 text-right font-normal text-text-3"
                      >
                        {t(`kpi.${kpi}`)}
                      </th>
                    ),
                  )}
                  <th
                    scope="col"
                    className="label-mono px-4 py-3 text-right font-normal text-text-3"
                  >
                    {t('conversion')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {metrics.jobs.map((job) => (
                  <tr key={job.jobId} className="hover:bg-panel">
                    <th scope="row" className="px-4 py-3 text-left font-normal">
                      <Link
                        href={`/app/jobs/${job.jobId}`}
                        className="text-foreground underline-offset-4 hover:underline"
                      >
                        {job.title}
                      </Link>
                      {job.published ? null : (
                        <span className="label-mono ml-2 text-text-3">{t('unpublished')}</span>
                      )}
                    </th>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {number(job.views)}
                    </td>
                    <Cell
                      value={job.applyStarts}
                      rate={conversionRate(job.applyStarts, job.views)}
                    />
                    <Cell
                      value={job.submissions}
                      rate={conversionRate(job.submissions, job.applyStarts)}
                    />
                    <Cell
                      value={job.confirmations}
                      rate={conversionRate(job.confirmations, job.submissions)}
                    />
                    <ConversionCell rate={conversionRate(job.confirmations, job.views)} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-text-3">{t('conversionNote')}</p>
      </section>
    </div>
  );
}

/**
 * Valor con su tasa desde la etapa anterior. La tasa vive en una ranura de ancho fijo que siempre
 * se pinta (vacía si no hay base), así los dígitos de la columna quedan alineados fila a fila.
 */
function Cell({ value, rate }: { value: number; rate: number | null }) {
  const format = useFormatter();
  return (
    <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
      {format.number(value)}
      <span className="ml-2 inline-block w-12 text-left text-xs text-text-3">
        {rate === null ? '' : `${String(rate)} %`}
      </span>
    </td>
  );
}

/** Conversión total: ámbar solo con un porcentaje real; sin base, "—" apagado. */
function ConversionCell({ rate }: { rate: number | null }) {
  const t = useTranslations('careersMetrics');
  return (
    <td
      className={cn(
        'px-4 py-3 text-right font-mono tabular-nums',
        rate === null ? 'text-text-3' : 'text-amber-text',
      )}
    >
      {rate === null ? (
        <>
          <span aria-hidden>—</span>
          <span className="sr-only">{t('noRate')}</span>
        </>
      ) : (
        `${String(rate)} %`
      )}
    </td>
  );
}
