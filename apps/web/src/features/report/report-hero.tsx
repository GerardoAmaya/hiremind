'use client';

import { useTranslations } from 'next-intl';
import type { ReportAdjustmentTarget, ReportView } from '@hiremind/shared';
import {
  Button,
  cn,
  HudFrame,
  Tag,
  VerdictScale,
  WeightDistribution,
  type DistributionTone,
} from '@hiremind/ui';
import {
  contributions,
  formatScore,
  PART_KEYS,
  partKeysFor,
  splitReasons,
  VERDICT_TONE,
  verdictBands,
} from '@/lib/report/report';

const PART_TONE: Record<(typeof PART_KEYS)[number], DistributionTone> = {
  behavioral: 'candidate',
  tests: 'amber',
  review: 'text',
  defense: 'muted',
  technical: 'amber',
};
const SWATCH: Record<(typeof PART_KEYS)[number], string> = {
  behavioral: 'bg-candidate',
  tests: 'bg-amber',
  review: 'bg-foreground/80',
  defense: 'bg-text-3',
  technical: 'bg-amber',
};
const VERDICT_TEXT = {
  pass: 'text-pass',
  candidate: 'text-candidate',
  amber: 'text-amber-text',
  fail: 'text-fail',
} as const;

type OnAdjust = ((target: ReportAdjustmentTarget) => void) | null;

/**
 * Módulo de puntaje y veredicto (marco HUD): total con un decimal, de qué está hecho (100 celdas:
 * cada parte aporta sus puntos; lo vacío es lo que no se ganó), y el veredicto sobre la regla de
 * bandas. Sin veredicto automático, el estado "requiere revisión humana" ocupa su lugar.
 */
export function ScoreHero({ view, onAdjust }: { view: ReportView; onAdjust: OnAdjust }) {
  const t = useTranslations('report');
  const tp = useTranslations('report.parts');
  const tv = useTranslations('report.verdicts');
  const tr = useTranslations('report.reasons');
  const points = contributions(view.parts);
  const keys = partKeysFor(view.evaluationMode);
  const adjustedTotal = view.score !== view.computedScore;
  const { blocking, info } = splitReasons(view.reviewReasons);
  const [whole, decimal] = formatScore(view.score).split('.');
  const composition = keys.map((k) => `${tp(k)} ${formatScore(points[k])}`).join(', ');
  const verdictTone = view.verdict ? VERDICT_TONE[view.verdict] : 'amber';

  return (
    <HudFrame className="grid grid-cols-1 gap-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      {/* Puntaje */}
      <div className="space-y-5 border-b border-border p-6 lg:border-b-0 lg:border-r">
        <div className="flex items-baseline justify-between gap-3">
          <p className="label-mono text-text-3">{t('score.label')}</p>
          <p className="label-mono text-text-3">
            {view.candidate.name}
            {' // '}
            {view.job.title}
          </p>
        </div>
        <p className="flex items-baseline gap-2">
          {view.score === null ? (
            <span className="font-condensed text-5xl font-medium text-text-3">
              {t('score.none')}
            </span>
          ) : (
            <>
              <span className="sr-only">{t('score.aria', { score: formatScore(view.score) })}</span>
              <span
                aria-hidden
                className="font-condensed text-8xl font-semibold leading-none tabular-nums text-amber-text"
              >
                {whole}
              </span>
              {decimal ? (
                <span
                  aria-hidden
                  className="font-condensed text-4xl font-semibold tabular-nums text-amber-text/80"
                >
                  .{decimal}
                </span>
              ) : null}
              <span aria-hidden className="font-mono text-sm text-text-3">
                / 100
              </span>
            </>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {adjustedTotal ? (
            <Tag tone="amber">
              {t('score.adjusted', { score: formatScore(view.computedScore) })}
            </Tag>
          ) : null}
          {view.renormalized ? <Tag tone="amber">{t('score.renormalized')}</Tag> : null}
        </div>
        {view.renormalized && view.missingParts.length > 0 ? (
          <p className="text-xs leading-5 text-text-2">
            {t('score.renormalizedBody', {
              parts: view.missingParts.map((k) => tp(k)).join(', '),
            })}
          </p>
        ) : null}

        <div className="space-y-2">
          <p className="label-mono text-text-3">{t('score.composition')}</p>
          <WeightDistribution
            label={t('score.compositionAria', {
              summary: composition,
              score: formatScore(view.score),
            })}
            parts={keys.map((key) => ({
              key,
              label: tp(key),
              value: Math.round(points[key]),
              tone: PART_TONE[key],
            }))}
          />
          <ul className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[0.6875rem] text-text-2">
            {keys.map((key) => (
              <li key={key} className="flex items-center gap-1.5">
                <span aria-hidden className={cn('inline-block size-2', SWATCH[key])} />
                {tp(key)} <span className="tabular-nums">+{formatScore(points[key])}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Veredicto */}
      <div className="space-y-5 p-6">
        <div className="flex items-center justify-between gap-3">
          <p className="label-mono text-text-3">{t('verdict.label')}</p>
          {onAdjust ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onAdjust('verdict');
              }}
            >
              {t('verdict.adjust')}
            </Button>
          ) : null}
        </div>

        {view.verdict ? (
          <div className="space-y-2">
            <p
              className={cn(
                'font-condensed text-5xl font-semibold uppercase leading-none tracking-tight',
                VERDICT_TEXT[verdictTone],
              )}
            >
              {tv(view.verdict)}
            </p>
            <p className="flex flex-wrap gap-2 text-xs">
              {view.verdictAdjusted ? (
                <Tag tone="amber">
                  {t('verdict.human', {
                    ai: view.aiVerdict ? tv(view.aiVerdict) : t('verdict.noneShort'),
                  })}
                </Tag>
              ) : (
                <Tag>{t('verdict.ai')}</Tag>
              )}
              {view.verdictClamped ? <Tag tone="amber">{t('verdict.clamped')}</Tag> : null}
            </p>
          </div>
        ) : (
          <p className="font-condensed text-4xl font-semibold uppercase leading-none text-amber-text">
            {t('verdict.pending')}
          </p>
        )}

        {view.needsHumanReview ? (
          <div className="relative border border-amber/60 bg-amber/10 py-3 pl-4 pr-3" role="note">
            <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-amber" />
            <p className="label-mono text-amber-text">▲ {t('verdict.review')}</p>
            <ul className="mt-2 space-y-1 text-sm text-text-2">
              {blocking.map((r) => (
                <li key={r}>{tr(r)}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {info.length > 0 ? (
          <ul aria-label={t('verdict.notes')} className="flex flex-wrap gap-2">
            {info.map((r) => (
              <li key={r}>
                <Tag>{tr(`short.${r}`)}</Tag>
              </li>
            ))}
          </ul>
        ) : null}

        <VerdictScale
          label={t('verdict.scaleAria', {
            score: formatScore(view.score),
            allowed: view.allowedVerdicts.map((v) => tv(v)).join(', ') || t('verdict.noneShort'),
          })}
          score={view.score}
          active={view.verdict}
          bands={verdictBands().map((b) => ({ ...b, label: tv(b.key) }))}
        />
        <p className="text-xs leading-5 text-text-3">{t('verdict.bandsNote')}</p>
      </div>
    </HudFrame>
  );
}

/** Desglose por parte: peso de la vacante y efectivo, puntaje (sistema vs. ajuste), aporte. */
export function PartsLedger({ view, onAdjust }: { view: ReportView; onAdjust: OnAdjust }) {
  const t = useTranslations('report.ledger');
  const tp = useTranslations('report.parts');
  const points = contributions(view.parts);
  const parts = partKeysFor(view.evaluationMode)
    .map((k) => view.parts.find((p) => p.key === k))
    .filter((p): p is ReportView['parts'][number] => p !== undefined);
  return (
    <div
      role="region"
      aria-label={t('caption')}
      tabIndex={0}
      className="overflow-x-auto border border-border bg-panel"
    >
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t('caption')}</caption>
        <thead>
          <tr className="border-b border-border bg-inset">
            {(['part', 'weight', 'score', 'contribution', 'status'] as const).map((col) => (
              <th
                key={col}
                scope="col"
                className={cn(
                  'label-mono whitespace-nowrap px-4 py-2.5 font-normal text-text-3',
                  col !== 'part' && col !== 'status' && 'text-right',
                )}
              >
                {t(`columns.${col}`)}
              </th>
            ))}
            <th scope="col" className="px-4 py-2.5">
              <span className="sr-only">{t('columns.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {parts.map((part, index) => (
            <tr key={part.key} className="border-b border-border last:border-b-0">
              <th scope="row" className="px-4 py-3 text-left font-normal">
                <span className="flex items-center gap-2.5">
                  <span aria-hidden className={cn('size-2.5', SWATCH[part.key])} />
                  <span className="font-mono text-[0.6875rem] text-text-3">0{index + 1}</span>
                  <span className="font-medium">{tp(part.key)}</span>
                </span>
              </th>
              <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
                {part.weight}%
                {part.effectiveWeight !== part.weight ? (
                  <span className="text-amber-text">
                    <span aria-hidden> → </span>
                    <span className="sr-only"> {t('effective')} </span>
                    {formatScore(part.effectiveWeight)}%
                  </span>
                ) : null}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
                {part.adjusted ? (
                  <span className="mr-2 text-text-3 line-through decoration-text-3/60">
                    <span className="sr-only">{t('system')} </span>
                    {formatScore(part.computedScore)}
                  </span>
                ) : null}
                <span className="text-base text-foreground">{formatScore(part.score)}</span>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums text-text-2">
                +{formatScore(points[part.key])}
              </td>
              <td className="px-4 py-3">
                <span className="flex flex-wrap gap-1.5">
                  {part.status !== 'ok' ? (
                    <Tag tone={part.status === 'missing' ? 'fail' : 'amber'}>
                      {t(`status.${part.status}`)}
                    </Tag>
                  ) : (
                    <Tag tone="pass">{t('status.ok')}</Tag>
                  )}
                  {part.adjusted ? <Tag tone="amber">{t('adjusted')}</Tag> : null}
                </span>
              </td>
              <td className="px-4 py-3 text-right">
                {onAdjust ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('adjustAria', { part: tp(part.key) })}
                    onClick={() => {
                      onAdjust(part.key);
                    }}
                  >
                    {t('adjust')}
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border bg-panel-raised">
            <th scope="row" className="px-4 py-3 text-left font-medium">
              {t('total')}
            </th>
            <td className="px-4 py-3 text-right font-mono tabular-nums">100%</td>
            <td className="px-4 py-3 text-right font-mono text-base tabular-nums text-amber-text">
              {formatScore(view.score)}
            </td>
            <td colSpan={3} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
