'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { JobComparison, JobComparisonItem, ReportPartKey } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  CellBar,
  cn,
  Notice,
  Skeleton,
  SortHeader,
  Tag,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { DecisionChip } from '@/features/interviews/decision-chip';
import { useResource } from '@/features/shell/use-resource';
import { reportApi } from '@/lib/api/report';
import {
  formatScore,
  nextSort,
  partKeysFor,
  sortComparison,
  VERDICT_TONE,
  type CompareDirection,
  type CompareKey,
} from '@/lib/report/report';

const TAG_TONE = { pass: 'pass', candidate: 'candidate', amber: 'amber', fail: 'fail' } as const;

/**
 * Comparador de candidatos de una vacante: puntaje final, veredicto y las partes del modo de la
 * vacante (las 4 del reto, o conductual + entrevista técnica). Tabla real
 * con cabeceras ordenables (botones con aria-sort: Tab + Enter/Espacio) y enlace al informe.
 */
export function JobComparisonPanel({ orgId, jobId }: { orgId: string; jobId: string }) {
  const t = useTranslations('comparison');
  const apiErrorText = useApiErrorText();
  const { state, reload } = useResource(`comparison:${orgId}:${jobId}`, (signal) =>
    reportApi.comparison(orgId, jobId, signal),
  );

  return (
    <section aria-labelledby="job-comparison" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="job-comparison" className="label-mono text-text-3">
          {t('title')}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {state.status === 'ready' ? (
            <p className="font-mono text-xs text-text-3">
              {t('count', { n: state.data.items.length })}
            </p>
          ) : null}
          <Link
            href={`/app/jobs/${encodeURIComponent(jobId)}/compare`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {t('compareLink')}
          </Link>
        </div>
      </div>
      {state.status === 'loading' ? (
        <div aria-busy="true">
          <p role="status" className="sr-only">
            {t('loading')}
          </p>
          <Skeleton className="h-40" />
        </div>
      ) : state.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="fail">{apiErrorText(state.code)}</Notice>
          <Button variant="outline" size="sm" onClick={reload}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <ComparisonTable data={state.data} />
      )}
    </section>
  );
}

export function ComparisonTable({ data }: { data: JobComparison }) {
  const t = useTranslations('comparison');
  const tp = useTranslations('report.parts');
  const [sort, setSort] = useState<{ key: CompareKey; direction: CompareDirection }>({
    key: 'score',
    direction: 'descending',
  });
  const rows = useMemo(
    () => sortComparison(data.items, sort.key, sort.direction),
    [data.items, sort],
  );
  const keys = partKeysFor(data.evaluationMode);
  const weightOf = (key: (typeof keys)[number]): number =>
    data.evaluationMode === 'TECHNICAL_INTERVIEW'
      ? key === 'behavioral' || key === 'technical'
        ? data.technicalWeights[key]
        : 0
      : key === 'technical'
        ? 0
        : data.weights[key];

  if (data.items.length === 0) {
    return (
      <p className="border border-dashed border-border px-4 py-6 text-sm text-text-3">
        {t('empty')}
      </p>
    );
  }

  const header = (key: CompareKey, label: string, align: 'left' | 'right' = 'right') => (
    <SortHeader
      key={key}
      align={align}
      direction={sort.key === key ? sort.direction : null}
      actionLabel={t('sortBy', { column: label })}
      onSort={() => {
        setSort((current) => nextSort(current, key));
      }}
    >
      {label}
    </SortHeader>
  );

  const sortedLabel =
    sort.key === 'name'
      ? t('columns.name')
      : sort.key === 'score'
        ? t('columns.score')
        : sort.key === 'verdict'
          ? t('columns.verdict')
          : tp(sort.key);

  return (
    <div className="space-y-2">
      <div
        role="region"
        aria-label={t('title')}
        tabIndex={0}
        className="relative overflow-x-auto border border-border bg-panel"
      >
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">
            {t('caption', {
              column: sortedLabel,
              direction: t(`direction.${sort.direction}`),
            })}
          </caption>
          <thead>
            <tr className="border-b border-border bg-inset">
              {header('name', t('columns.name'), 'left')}
              {header('score', t('columns.score'))}
              {header('verdict', t('columns.verdict'), 'left')}
              <th scope="col" className="hidden px-4 py-1.5 text-left font-normal sm:table-cell">
                <span className="label-mono text-text-3">{t('columns.decision')}</span>
              </th>
              {keys.map((key) => header(key, tp(key)))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <Row
                key={row.interviewId}
                keys={keys}
                row={row}
                rank={index + 1}
                leader={index === 0}
                byScore={sort.key === 'score'}
              />
            ))}
          </tbody>
        </table>
      </div>
      <p className="font-mono text-[0.6875rem] text-text-3">
        {t('weights', {
          summary: keys.map((k) => `${tp(k)} ${weightOf(k)}%`).join(' · '),
        })}
      </p>
    </div>
  );
}

function Row({
  keys,
  row,
  rank,
  leader,
  byScore,
}: {
  keys: readonly ReportPartKey[];
  row: JobComparisonItem;
  rank: number;
  leader: boolean;
  byScore: boolean;
}) {
  const t = useTranslations('comparison');
  const tv = useTranslations('report.verdicts');
  const tone = row.verdict ? TAG_TONE[VERDICT_TONE[row.verdict]] : 'neutral';
  return (
    <tr
      className={cn(
        'group border-b border-border last:border-b-0 transition-colors duration-150 hover:bg-panel-raised focus-within:bg-panel-raised',
      )}
    >
      <th scope="row" className="px-4 py-3 text-left font-normal">
        <span className="flex items-center gap-3">
          <span
            className={cn(
              'w-5 font-mono text-[0.6875rem] tabular-nums',
              leader && byScore ? 'text-amber-text' : 'text-text-3',
            )}
          >
            {String(rank).padStart(2, '0')}
          </span>
          <Link
            href={`/app/interviews/${row.interviewId}`}
            className="font-medium hover:text-amber-text"
          >
            {row.candidateName}
          </Link>
        </span>
      </th>
      <td className="px-4 py-3 text-right">
        <span className="font-condensed text-xl font-semibold tabular-nums">
          {formatScore(row.score)}
        </span>
      </td>
      <td className="px-4 py-3">
        <span className="flex flex-wrap items-center gap-1.5">
          {row.verdict ? (
            <Tag tone={tone}>{tv(row.verdict)}</Tag>
          ) : (
            <Tag>{row.reportStatus ? t(`report.${row.reportStatus}`) : t('report.none')}</Tag>
          )}
          {row.needsHumanReview ? <Tag tone="amber">{t('review')}</Tag> : null}
        </span>
      </td>
      <td className="hidden px-4 py-3 sm:table-cell">
        <DecisionChip decision={row.decision} />
      </td>
      {keys.map((key) => {
        const score = row.parts.find((p) => p.key === key)?.score ?? null;
        return (
          <td key={key} className="px-4 py-3 text-right">
            <span className="inline-flex items-center gap-2">
              <CellBar
                filled={score === null ? 0 : Math.round(score / 10)}
                cells={10}
                tone={
                  score === null ? 'muted' : score >= 70 ? 'pass' : score >= 50 ? 'amber' : 'fail'
                }
                className="hidden w-16 xl:flex"
              />
              <span className="w-9 font-mono text-xs tabular-nums">{formatScore(score)}</span>
            </span>
          </td>
        );
      })}
    </tr>
  );
}
