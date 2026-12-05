'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { z } from 'zod';
import {
  COMPARE_MAX_SELECTED,
  COMPARE_MIN_SELECTED,
  REDACTED_QUOTE,
  type CompareFinding,
  type JobCandidateCompareItem,
  type JobCandidateComparison,
  type ReportPartKey,
} from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  CellBar,
  cn,
  EvidenceChip,
  formatClock,
  Notice,
  PageHeader,
  Skeleton,
  SortHeader,
  StatusChip,
  Tag,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { DecisionChip } from '@/features/interviews/decision-chip';
import { useDateFormat } from '@/features/shell/format';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { ApiError } from '@/lib/api/errors';
import { reportApi } from '@/lib/api/report';
import { interviewTone } from '@/lib/hiring/status';
import {
  bestIndexes,
  interviewEvidenceHref,
  nextRankSort,
  parseSelection,
  partKeysOf,
  partScore,
  partWeight,
  selectedItems,
  sortRanking,
  toggleSelection,
  verdictRank,
  type RankDirection,
  type RankKey,
} from '@/lib/report/compare';
import {
  evidenceSection,
  evidenceSource,
  formatScore,
  isQuoteRef,
  VERDICT_TONE,
} from '@/lib/report/report';

const scoreTone = (score: number | null) =>
  score === null ? 'muted' : score >= 70 ? 'pass' : score >= 50 ? 'amber' : 'fail';

/**
 * "Comparar candidatos" de una vacante: matriz lado a lado (2 a 4 candidatos, filas alineadas,
 * el mejor valor de cada fila marcado con ★ y texto, nunca solo color) y ranking ordenable de
 * todos los que tienen informe. Lee solo lo que el informe ya calculó (GET .../compare).
 */
export function CandidateCompare({ jobId }: { jobId: string }) {
  const t = useTranslations('compare');
  const apiErrorText = useApiErrorText();
  const { organization } = useSession();
  // Id con forma inválida: 404 sin llamar a la API.
  const validId = z.uuid().safeParse(jobId).success;
  const { state, reload } = useResource(`compare:${organization.id}:${jobId}`, (signal) => {
    if (!validId) return Promise.reject(new ApiError('not_found', 404, 'Invalid id'));
    return reportApi.compare(organization.id, jobId, signal);
  });

  const jobHref = `/app/jobs/${encodeURIComponent(jobId)}`;
  const back = (
    <Link href={jobHref} className={buttonVariants({ variant: 'ghost' })}>
      ← {t('back')}
    </Link>
  );

  if (state.status === 'error' && state.code === 'not_found') {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('notFound')} />
        <Link href="/app/jobs" className={buttonVariants({ variant: 'outline' })}>
          ← {t('backJobs')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={
          state.status === 'ready' ? (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link href={jobHref} className="hover:text-amber-text">
                {state.data.job.title}
              </Link>
              <span className="font-mono text-xs text-text-3">
                {t('count', { n: state.data.items.length })}
              </span>
            </span>
          ) : (
            t('lede')
          )
        }
        actions={back}
      />
      {state.status === 'loading' ? (
        <CompareSkeleton label={t('loading')} />
      ) : state.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="fail">{apiErrorText(state.code)}</Notice>
          <Button variant="outline" size="sm" onClick={reload}>
            {t('retry')}
          </Button>
        </div>
      ) : state.data.items.length < COMPARE_MIN_SELECTED ? (
        <EmptyCompare n={state.data.items.length} jobHref={jobHref} />
      ) : (
        <CompareBody data={state.data} />
      )}
    </div>
  );
}

function CompareSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" className="space-y-6">
      <p role="status" className="sr-only">
        {label}
      </p>
      <Skeleton className="h-12 w-full max-w-xl" />
      <div className="grid grid-cols-[10rem_repeat(3,minmax(0,1fr))] gap-px overflow-hidden border border-border bg-border">
        {Array.from({ length: 24 }, (_, i) => (
          <Skeleton key={i} className="h-12 rounded-none" />
        ))}
      </div>
      <Skeleton className="h-48" />
    </div>
  );
}

function EmptyCompare({ n, jobHref }: { n: number; jobHref: string }) {
  const t = useTranslations('compare');
  return (
    <div className="flex flex-col gap-4 border border-dashed border-border px-5 py-10 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1">
        <p className="font-medium">{t('emptyTitle')}</p>
        <p className="max-w-prose text-sm text-text-2">
          {t('emptyBody', { n, min: COMPARE_MIN_SELECTED })}
        </p>
      </div>
      <Link href={jobHref} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
        {t('back')}
      </Link>
    </div>
  );
}

export function CompareBody({ data }: { data: JobCandidateComparison }) {
  const t = useTranslations('compare');
  const params = useSearchParams();
  const [selected, setSelected] = useState<string[]>(() =>
    parseSelection(params.get('ids'), data.items),
  );
  const [notice, setNotice] = useState<'max' | 'min' | null>(null);

  // La selección vive en la URL (?ids=...) para volver a ella o pasársela a otro reclutador.
  const update = useCallback((next: string[]) => {
    setSelected(next);
    const url = new URL(window.location.href);
    url.searchParams.set('ids', next.join(','));
    window.history.replaceState(window.history.state, '', url);
  }, []);

  const toggle = useCallback(
    (id: string) => {
      if (!selected.includes(id) && selected.length >= COMPARE_MAX_SELECTED) {
        setNotice('max');
        return;
      }
      setNotice(null);
      update(toggleSelection(selected, id));
    },
    [selected, update],
  );

  const columns = selectedItems(data.items, selected);
  const keys = useMemo(() => partKeysOf(data.items), [data.items]);

  return (
    <div className="space-y-10">
      <section aria-labelledby="compare-matrix" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="compare-matrix" className="label-mono text-text-3">
            {t('matrix.title')}
          </h2>
          <p className="font-mono text-xs text-text-3" aria-live="polite">
            {t('pick.count', { n: selected.length, max: COMPARE_MAX_SELECTED })}
          </p>
        </div>
        <SelectedBar
          columns={columns}
          onRemove={(id) => {
            setNotice(null);
            update(toggleSelection(selected, id));
          }}
        />
        <div aria-live="polite">
          {notice === 'max' ? (
            <Notice tone="warn">{t('pick.max', { max: COMPARE_MAX_SELECTED })}</Notice>
          ) : null}
        </div>
        {columns.length < COMPARE_MIN_SELECTED ? (
          <p className="border border-dashed border-border px-4 py-6 text-sm text-text-3">
            {t('pick.min', { min: COMPARE_MIN_SELECTED })}
          </p>
        ) : (
          <CompareMatrix columns={columns} keys={keys} />
        )}
        <p className="font-mono text-[0.6875rem] text-text-3">{t('matrix.legend')}</p>
      </section>

      <RankingTable items={data.items} keys={keys} selected={selected} onToggle={toggle} />
    </div>
  );
}

/** Candidatos en la matriz, con botón para quitarlos (sin bajar al ranking). */
function SelectedBar({
  columns,
  onRemove,
}: {
  columns: readonly JobCandidateCompareItem[];
  onRemove: (id: string) => void;
}) {
  const t = useTranslations('compare');
  return (
    <ul aria-label={t('pick.legend')} className="flex flex-wrap gap-2">
      {columns.map((item, i) => (
        <li key={item.interviewId}>
          <span className="inline-flex h-8 items-center gap-2 border border-border bg-panel pl-2 text-sm">
            <span aria-hidden className="font-mono text-[0.6875rem] text-text-3">
              {String.fromCharCode(65 + i)}
            </span>
            <span className="max-w-[12rem] truncate">{item.candidateName}</span>
            <button
              type="button"
              onClick={() => {
                onRemove(item.interviewId);
              }}
              className="flex h-full w-8 items-center justify-center border-l border-border font-mono text-text-3 transition-colors duration-150 hover:text-fail focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span aria-hidden>×</span>
              <span className="sr-only">{t('pick.remove', { name: item.candidateName })}</span>
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Marca del mejor valor de la fila: estrella y palabra (forma + texto, no solo color). */
function BestMark() {
  const t = useTranslations('compare.matrix');
  return (
    <span className="label-mono inline-flex items-center gap-1 text-amber-text">
      <span aria-hidden>★</span>
      {t('best')}
    </span>
  );
}

function Cell({ best, children }: { best: boolean; children: ReactNode }) {
  return (
    <td
      className={cn(
        'relative min-w-[13rem] sm:min-w-[15rem] border-l border-border px-4 py-3 align-top',
        best && 'bg-amber/5',
      )}
    >
      {best ? <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-amber" /> : null}
      <div className="space-y-2">
        {children}
        {best ? <BestMark /> : null}
      </div>
    </td>
  );
}

function RowHead({ children, detail }: { children: ReactNode; detail?: ReactNode }) {
  return (
    <th
      scope="row"
      className="sticky left-0 z-10 w-28 min-w-[7rem] border-r border-border bg-panel px-3 py-3 text-left align-top font-normal sm:w-40 sm:min-w-[9rem] sm:px-4"
    >
      <span className="label-mono block text-text-2">{children}</span>
      {detail ? (
        <span className="mt-1 block font-mono text-[0.6875rem] text-text-3">{detail}</span>
      ) : null}
    </th>
  );
}

export function CompareMatrix({
  columns,
  keys,
}: {
  columns: readonly JobCandidateCompareItem[];
  keys: readonly ReportPartKey[];
}) {
  const t = useTranslations('compare');
  const tm = useTranslations('compare.matrix');
  const tp = useTranslations('report.parts');
  const tv = useTranslations('report.verdicts');
  const ts = useTranslations('interviews.statuses');
  const dates = useDateFormat();

  const bestVerdict = bestIndexes(columns.map((c) => verdictRank(c.verdict)));
  const bestScore = bestIndexes(columns.map((c) => c.score));

  return (
    <div
      role="region"
      aria-label={tm('region')}
      tabIndex={0}
      className="relative overflow-x-auto border border-border bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">{tm('caption', { n: columns.length })}</caption>
        <thead>
          <tr className="border-b border-border bg-inset">
            <th
              scope="col"
              className="sticky left-0 z-10 border-r border-border bg-inset px-3 py-3 text-left font-normal sm:px-4"
            >
              <span className="label-mono text-text-3">{tm('attribute')}</span>
            </th>
            {columns.map((c, i) => (
              <th
                key={c.interviewId}
                scope="col"
                className="min-w-[13rem] sm:min-w-[15rem] border-l border-border px-4 py-3 text-left align-top font-normal"
              >
                <span className="flex items-baseline gap-2">
                  <span aria-hidden className="font-mono text-[0.6875rem] text-text-3">
                    {String.fromCharCode(65 + i)}
                  </span>
                  <span className="min-w-0 break-words font-condensed text-lg font-semibold">
                    {c.candidateName}
                  </span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-border [&>tr:last-child]:border-b-0">
          <tr>
            <RowHead>{tm('verdict')}</RowHead>
            {columns.map((c, i) => (
              <Cell key={c.interviewId} best={bestVerdict.has(i)}>
                <span className="flex flex-wrap items-center gap-1.5">
                  {c.verdict ? (
                    <Tag tone={VERDICT_TONE[c.verdict]}>{tv(c.verdict)}</Tag>
                  ) : (
                    <Tag>{tm('noVerdict')}</Tag>
                  )}
                  {c.verdictAdjusted ? <Tag tone="amber">{tm('adjusted')}</Tag> : null}
                </span>
              </Cell>
            ))}
          </tr>
          <tr>
            <RowHead detail={tm('scoreDetail')}>{tm('score')}</RowHead>
            {columns.map((c, i) => (
              <Cell key={c.interviewId} best={bestScore.has(i)}>
                <p className="flex items-baseline gap-1.5">
                  <span className="font-condensed text-4xl font-semibold leading-none tabular-nums text-amber-text">
                    {formatScore(c.score)}
                  </span>
                  <span className="font-mono text-xs text-text-3">/ 100</span>
                </p>
                <CellBar
                  filled={c.score === null ? 0 : Math.round(c.score / 5)}
                  cells={20}
                  tone={scoreTone(c.score)}
                />
                {c.renormalized ? (
                  <p className="font-mono text-[0.6875rem] text-text-3">{tm('renormalized')}</p>
                ) : null}
              </Cell>
            ))}
          </tr>
          {keys.map((key) => {
            const best = bestIndexes(columns.map((c) => partScore(c, key)));
            const weight = partWeight(columns, key);
            return (
              <tr key={key}>
                <RowHead detail={weight === null ? undefined : tm('weight', { weight })}>
                  {tp(key)}
                </RowHead>
                {columns.map((c, i) => {
                  const part = c.parts.find((p) => p.key === key);
                  const score = part?.score ?? null;
                  return (
                    <Cell key={c.interviewId} best={best.has(i)}>
                      <span className="flex items-center gap-3">
                        <span className="w-10 font-mono text-base tabular-nums">
                          {formatScore(score)}
                        </span>
                        <CellBar
                          filled={score === null ? 0 : Math.round(score / 10)}
                          cells={10}
                          tone={scoreTone(score)}
                          className="w-24"
                        />
                      </span>
                      {part && part.status !== 'ok' ? (
                        <Tag tone="amber">{tm(`partStatus.${part.status}`)}</Tag>
                      ) : null}
                      {part?.adjusted ? <Tag tone="amber">{tm('adjusted')}</Tag> : null}
                    </Cell>
                  );
                })}
              </tr>
            );
          })}
          <tr>
            <RowHead>{tm('strengths')}</RowHead>
            {columns.map((c) => (
              <Cell key={c.interviewId} best={false}>
                <Findings item={c} side="strengths" />
              </Cell>
            ))}
          </tr>
          <tr>
            <RowHead>{tm('concerns')}</RowHead>
            {columns.map((c) => (
              <Cell key={c.interviewId} best={false}>
                <Findings item={c} side="concerns" />
              </Cell>
            ))}
          </tr>
          <tr>
            <RowHead>{tm('decision')}</RowHead>
            {columns.map((c) => (
              <Cell key={c.interviewId} best={false}>
                <span className="flex flex-wrap items-center gap-2">
                  <DecisionChip decision={c.decision} />
                  {c.decision !== 'PENDING' && c.decidedAt ? (
                    <span className="font-mono text-xs text-text-3">
                      {tm('decidedAt', { at: dates.date(c.decidedAt) })}
                    </span>
                  ) : null}
                </span>
              </Cell>
            ))}
          </tr>
          <tr>
            <RowHead>{tm('status')}</RowHead>
            {columns.map((c) => (
              <Cell key={c.interviewId} best={false}>
                <span className="flex flex-wrap items-center gap-2">
                  <StatusChip
                    tone={interviewTone(c.interviewStatus)}
                    label={ts(c.interviewStatus)}
                  />
                  {c.needsHumanReview ? <Tag tone="amber">{tm('review')}</Tag> : null}
                  {c.dataPurged ? <Tag>{tm('purged')}</Tag> : null}
                </span>
                <Link
                  href={`/app/interviews/${encodeURIComponent(c.interviewId)}#report`}
                  className="inline-flex font-mono text-xs uppercase tracking-[0.12em] text-amber-text underline-offset-4 hover:underline"
                >
                  {t('matrix.openReport')}
                  <span className="sr-only">: {c.candidateName}</span>
                </Link>
              </Cell>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Findings({
  item,
  side,
}: {
  item: JobCandidateCompareItem;
  side: 'strengths' | 'concerns';
}) {
  const tm = useTranslations('compare.matrix');
  const findings = item[side];
  const total = side === 'strengths' ? item.strengthCount : item.concernCount;
  if (item.narrativeMissing) {
    return <p className="text-xs text-text-3">{tm('narrativeMissing')}</p>;
  }
  if (findings.length === 0) return <p className="text-xs text-text-3">{tm('none')}</p>;
  const strength = side === 'strengths';
  return (
    <div className="space-y-2">
      <ol className="space-y-2">
        {findings.map((finding) => (
          <FindingItem
            key={finding.index}
            interviewId={item.interviewId}
            finding={finding}
            side={side}
            prefix={strength ? 'S' : 'C'}
          />
        ))}
      </ol>
      {total > findings.length ? (
        <p className="font-mono text-[0.6875rem] text-text-3">
          {tm('more', { n: total - findings.length })}
        </p>
      ) : null}
    </div>
  );
}

function FindingItem({
  interviewId,
  finding,
  side,
  prefix,
}: {
  interviewId: string;
  finding: CompareFinding;
  side: 'strengths' | 'concerns';
  prefix: 'S' | 'C';
}) {
  const t = useTranslations('report.evidence');
  const tf = useTranslations('report.findings');
  const tsec = useTranslations('report.sections');
  const strength = side === 'strengths';
  return (
    <li className="relative border border-border bg-inset py-2 pl-4 pr-2">
      <span
        aria-hidden
        className={cn('absolute inset-y-0 left-0 w-[3px]', strength ? 'bg-pass' : 'bg-fail')}
      />
      <p className="flex items-baseline gap-2 text-sm">
        <span className={cn('font-mono text-xs', strength ? 'text-pass' : 'text-fail')}>
          {prefix}
          {finding.index + 1}
        </span>
        <span className="min-w-0 break-words">{finding.title}</span>
      </p>
      {finding.evidence.length > 0 ? (
        <ul aria-label={tf('evidenceFor', { title: finding.title })} className="mt-2 space-y-1">
          {finding.evidence.map(({ evidence, evidenceIndex }) => {
            const { ref } = evidence;
            // Citas de voz: conductual, defensa o entrevista técnica (modo TECHNICAL_INTERVIEW).
            const quote = isQuoteRef(ref);
            const redacted = quote && ref.quote === REDACTED_QUOTE;
            const source = evidenceSource(evidence, formatClock);
            const section = evidenceSection(ref.kind);
            return (
              <li key={evidenceIndex}>
                <EvidenceChip
                  kind={t(`kind.${ref.kind}`)}
                  tone={quote ? 'candidate' : 'amber'}
                  quoted={quote && !redacted}
                  source={source === '' ? undefined : source}
                  href={interviewEvidenceHref(interviewId, {
                    side,
                    finding: finding.index,
                    evidence: evidenceIndex,
                  })}
                  actionLabel={t('goTo', { section: tsec(section) })}
                >
                  {redacted ? t('redacted') : quote ? ref.quote : evidence.label}
                </EvidenceChip>
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

/** Ranking de todos los candidatos con informe: ordenable y con la casilla "en la matriz". */
export function RankingTable({
  items,
  keys,
  selected,
  onToggle,
}: {
  items: readonly JobCandidateCompareItem[];
  keys: readonly ReportPartKey[];
  selected: readonly string[];
  onToggle: (id: string) => void;
}) {
  const t = useTranslations('compare.ranking');
  const tp = useTranslations('report.parts');
  const tv = useTranslations('report.verdicts');
  const [sort, setSort] = useState<{ key: RankKey; direction: RankDirection }>({
    key: 'score',
    direction: 'descending',
  });
  const rows = useMemo(() => sortRanking(items, sort.key, sort.direction), [items, sort]);
  const full = selected.length >= COMPARE_MAX_SELECTED;

  const label = (key: RankKey) =>
    key === 'name'
      ? t('name')
      : key === 'score'
        ? t('score')
        : key === 'verdict'
          ? t('verdict')
          : tp(key.slice('part:'.length) as ReportPartKey);

  const header = (key: RankKey, align: 'left' | 'right' = 'right') => (
    <SortHeader
      key={key}
      align={align}
      direction={sort.key === key ? sort.direction : null}
      actionLabel={t('sortBy', { column: label(key) })}
      onSort={() => {
        setSort((current) => nextRankSort(current, key));
      }}
    >
      {label(key)}
    </SortHeader>
  );

  return (
    <section aria-labelledby="compare-ranking" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="compare-ranking" className="label-mono text-text-3">
          {t('title')}
        </h2>
        <p id="compare-ranking-help" className="text-xs text-text-3">
          {full ? t('full', { max: COMPARE_MAX_SELECTED }) : t('help')}
        </p>
      </div>
      <div
        role="region"
        aria-label={t('region')}
        tabIndex={0}
        className="relative overflow-x-auto border border-border bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">
            {t('caption', { column: label(sort.key), direction: t(`direction.${sort.direction}`) })}
          </caption>
          <thead>
            <tr className="border-b border-border bg-inset">
              <th scope="col" className="w-12 px-4 py-1.5 text-left font-normal">
                <span className="label-mono text-text-3">{t('inMatrix')}</span>
              </th>
              {header('name', 'left')}
              {header('score')}
              {header('verdict', 'left')}
              <th scope="col" className="px-4 py-1.5 text-left font-normal">
                <span className="label-mono text-text-3">{t('decision')}</span>
              </th>
              {keys.map((key) => header(`part:${key}`))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const checked = selected.includes(row.interviewId);
              const id = `rank-${row.interviewId}`;
              return (
                <tr
                  key={row.interviewId}
                  className={cn(
                    'border-b border-border last:border-b-0 transition-colors duration-150 hover:bg-panel-raised',
                    checked && 'bg-amber/5',
                  )}
                >
                  <td className="px-4 py-2.5">
                    <input
                      id={id}
                      type="checkbox"
                      checked={checked}
                      aria-disabled={!checked && full ? true : undefined}
                      aria-describedby="compare-ranking-help"
                      onChange={() => {
                        onToggle(row.interviewId);
                      }}
                      className="size-4 accent-amber"
                    />
                    <label htmlFor={id} className="sr-only">
                      {t('toggle', { name: row.candidateName })}
                    </label>
                  </td>
                  <th scope="row" className="px-4 py-2.5 text-left font-normal">
                    <span className="flex items-center gap-3">
                      <span className="w-5 font-mono text-[0.6875rem] tabular-nums text-text-3">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <Link
                        href={`/app/interviews/${encodeURIComponent(row.interviewId)}#report`}
                        className="font-medium hover:text-amber-text"
                      >
                        {row.candidateName}
                      </Link>
                    </span>
                  </th>
                  <td className="px-4 py-2.5 text-right">
                    <span className="font-condensed text-xl font-semibold tabular-nums">
                      {formatScore(row.score)}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    {row.verdict ? (
                      <Tag tone={VERDICT_TONE[row.verdict]}>{tv(row.verdict)}</Tag>
                    ) : (
                      <Tag>{t('noVerdict')}</Tag>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <DecisionChip decision={row.decision} />
                  </td>
                  {keys.map((key) => (
                    <td key={key} className="px-4 py-2.5 text-right">
                      <span className="font-mono text-xs tabular-nums">
                        {formatScore(partScore(row, key))}
                      </span>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
